import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { contentHash } from '../content-hash.js';
import { z } from 'zod';
import {
  draftSchema,
  noteSchema,
  privateDraftSchema,
  taskListSchema,
  taskSetSchema,
  taskVersionSchema,
  versionContent,
  type TaskDraftAnswer,
} from '../tasks/task.schema.js';
import { tool, type Call } from './client.js';

const taskId = z.guid();
const draftRevision = z.string().regex(/^[a-f0-9]{64}$/);
const { id, text, weight, required } = versionContent.shape.criteria.unwrap().element.shape;
const criterion = z.strictObject({
  id,
  text,
  weight: weight.unwrap(),
  required: required.unwrap(),
  passExample: z.string().optional(),
  failExample: z.string().optional(),
});
const passMark = versionContent.shape.passMark.unwrap();
const edit = z.strictObject({
  taskId,
  revision: z.union([draftRevision, z.guid()]).describe('Copy revision from get_rubric.'),
  step: z
    .int()
    .positive()
    .nullable()
    .describe('One-based TaskStep number, or null for the whole Task.'),
  criteria: z
    .array(criterion)
    .min(1)
    .describe('Complete ordered list. Omitted examples are retained by criterion ID.'),
  passMark,
  scoring: z
    .union([
      z.strictObject({ rule: z.literal('all_must_pass') }),
      z.strictObject({
        rule: z.literal('weighted'),
        passMark,
        rubricWeight: z.number().positive(),
      }),
    ])
    .optional()
    .describe('Only supply this to change how Checks and Rubric combine.'),
  finalAnswer: z
    .string()
    .refine((value) => !!value.trim(), 'Give a reference answer.')
    .optional(),
  reasoning: z.string().optional(),
  goodReplies: z.array(z.string()).optional().describe('Validation examples that must all pass.'),
  badReplies: z.array(z.string()).optional().describe('Validation examples that must all fail.'),
});
type Edit = z.infer<typeof edit>;
type Content = z.infer<typeof draftSchema>;

export function digest(draft: TaskDraftAnswer) {
  return contentHash(privateDraftSchema.parse(draft));
}

function rubric(c: Content) {
  const answer = draftSchema.parse(c.answer ?? {});
  return {
    prompt: c.prompt,
    reasoning: c.reasoning,
    finalAnswer: answer.finalAnswer,
    goodReplies: answer.goodReplies,
    badReplies: answer.badReplies,
    criteria: c.criteria ?? [],
    passMark: c.passMark ?? versionContent.shape.passMark.parse(undefined),
    scoring: c.scoring ?? versionContent.shape.scoring.parse(undefined),
  };
}

function read(content: Content) {
  return {
    task: rubric(content),
    steps: draftSchema
      .array()
      .parse(content.steps ?? [])
      .map((s, i) => ({ step: i + 1, session: s.session ?? 1, ...rubric(s) })),
  };
}

function describe(draft: TaskDraftAnswer) {
  return {
    taskId: draft.taskId,
    basedOnVersionId: draft.basedOnVersionId,
    revision: digest(draft),
    ...read(draft.content),
  };
}

async function saved(call: Call, task: string, versionId: string) {
  const value = await call('GET', '/task-versions/' + versionId);
  const {
    taskId,
    versionId: found,
    hasMyDraft,
  } = taskVersionSchema.pick({ taskId: true, versionId: true, hasMyDraft: true }).parse(value);
  if (taskId !== task || found !== versionId)
    throw new Error('The version does not match the task.');
  return {
    taskId,
    versionId,
    hasMyDraft,
    revision: hasMyDraft ? null : versionId,
    ...read(draftSchema.parse(value)),
  };
}

export function draftPath(task: string) {
  return '/tasks/' + task + '/draft';
}

export async function current(call: Call, task: string, expected?: string) {
  const draft = privateDraftSchema.parse(await call('GET', draftPath(task)));
  if (draft.taskId !== task || (expected && digest(draft) !== expected))
    throw new Error('The private draft changed. Read it again with get_rubric.');
  return draft;
}

function update(content: Content, input: Edit): Content {
  const { step, passMark, scoring, finalAnswer, reasoning, goodReplies, badReplies } = input;
  const steps = draftSchema.array().parse(content.steps ?? []);
  const target = step === null ? content : steps[step - 1];
  if (!target) throw new Error('Choose an existing TaskStep or null for the whole Task.');
  const rule = scoring ?? target.scoring;
  if (
    rule &&
    typeof rule === 'object' &&
    !Array.isArray(rule) &&
    rule.rule === 'weighted' &&
    !z.number().positive().safeParse(rule.rubricWeight).success
  )
    throw new Error('Supply a positive rubricWeight for weighted scoring.');
  const previous = draftSchema.array().parse(target.criteria ?? []);
  const criteria = versionContent.shape.criteria.parse(
    input.criteria.map((c) => ({
      ...previous.find((old) => old.id === c.id),
      ...c,
    })),
  );
  const replacement = {
    ...target,
    criteria,
    passMark,
    ...(scoring && { scoring }),
    ...(reasoning !== undefined && { reasoning }),
    ...((finalAnswer !== undefined || goodReplies || badReplies) && {
      answer: {
        ...draftSchema.parse(target.answer ?? {}),
        ...(finalAnswer !== undefined && { finalAnswer }),
        ...(goodReplies && { goodReplies }),
        ...(badReplies && { badReplies }),
      },
    }),
  };
  if (step === null) return replacement;
  steps[step - 1] = replacement;
  return { ...content, steps };
}

async function setDraft(call: Call, input: Edit) {
  const { taskId, revision } = input;
  const path = draftPath(taskId);
  if (new Set(input.criteria.map((c) => c.id)).size !== input.criteria.length)
    throw new Error('Give each Criterion a different ID.');
  let draft: TaskDraftAnswer;
  if (draftRevision.safeParse(revision).success) {
    draft = await current(call, taskId, revision);
  } else {
    const version = await saved(call, taskId, revision);
    if (version.hasMyDraft)
      throw new Error('A private draft exists. Read it with get_rubric without versionId.');
    if (input.step !== null && input.step > version.steps.length)
      throw new Error('Choose an existing TaskStep or null for the whole Task.');
    // Only the API can copy a version into an editable draft with its complete Checks.
    draft = privateDraftSchema.parse(await call('POST', path, { fromVersionId: revision }, '*'));
    if (draft.taskId !== taskId || draft.basedOnVersionId !== revision)
      throw new Error('The private draft does not match the requested version.');
  }
  return describe(
    privateDraftSchema.parse(await call('PUT', path, update(draft.content, input), digest(draft))),
  );
}

export function registerRubrics(server: McpServer, call: Call) {
  server.registerTool(
    'list_task_sets',
    {
      description: 'List Task sets in this Project.',
      inputSchema: z.strictObject({}),
    },
    () => tool(async () => taskSetSchema.array().parse(await call('GET', '/task-sets'))),
  );
  server.registerTool(
    'list_tasks',
    {
      description:
        'Find Task IDs, latest version IDs and private drafts, optionally within a Task set.',
      inputSchema: z.strictObject({ taskSetId: z.guid().optional() }),
    },
    ({ taskSetId }) =>
      tool(async () =>
        taskListSchema.element
          .pick({
            taskId: true,
            taskSetId: true,
            key: true,
            name: true,
            versionId: true,
            number: true,
            hasMyDraft: true,
            state: true,
            graderTypes: true,
          })
          .array()
          .parse(await call('GET', '/tasks' + (taskSetId ? '?taskSetId=' + taskSetId : ''))),
      ),
  );
  server.registerTool(
    'get_rubric',
    {
      description:
        'Read Task and TaskStep rubrics and revision. Omit versionId to read your private draft. A saved version with a private draft is read-only.',
      inputSchema: z.strictObject({ taskId, versionId: z.guid().optional() }),
    },
    ({ taskId, versionId }) =>
      tool(async () =>
        versionId ? saved(call, taskId, versionId) : describe(await current(call, taskId)),
      ),
  );
  server.registerTool(
    'set_rubric_draft',
    {
      description:
        'Replace one Rubric in your private draft. A saved version revision first starts a private draft. Saving a version is a separate action.',
      inputSchema: edit,
    },
    (input) => tool(() => setDraft(call, input)),
  );
  server.registerTool(
    'save_task_version',
    {
      description:
        'Save the entire reviewed private draft as a new Task version. This does not publish a Task set or run a Judge.',
      inputSchema: z.strictObject({ taskId, revision: draftRevision, note: noteSchema }),
    },
    ({ taskId, revision, note }) =>
      tool(async () => {
        const { basedOnVersionId } = await current(call, taskId, revision);
        return taskVersionSchema
          .pick({ taskId: true, versionId: true, number: true })
          .parse(
            await call(
              'POST',
              '/tasks/' + taskId + '/versions',
              { basedOnVersionId, note },
              revision,
            ),
          );
      }),
  );
}
