import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { isWorkspacePath } from '@goblet/contracts';
import { z } from 'zod';
import {
  createTaskSchema,
  draftSchema,
  editTaskSchema,
  privateDraftSchema,
  taskStepSchema,
} from '../tasks/task.schema.js';
import { current, digest, draftPath } from './rubrics.js';
import { tool, type Call } from './client.js';

const task = z.strictObject({ taskId: z.guid() });
const draft = task.extend({
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .describe('Revision returned by the last draft read or edit.'),
});
const step = z.int().positive().describe('One-based TaskStep.');
const scope = draft.extend({
  step: step.nullable().describe('One-based TaskStep, or null for the whole task.'),
});
const file = scope.extend({
  path: z
    .string()
    .min(1)
    .refine((p) => !p.includes('\\') && isWorkspacePath(p), 'Use a workspace-relative path.'),
  purpose: z.enum(['input', 'solution']).default('input'),
});
type Content = z.infer<typeof draftSchema>;

function view(value: unknown) {
  const row = privateDraftSchema.parse(value);
  return { ...row, revision: digest(row) };
}
async function change(call: Call, p: z.infer<typeof draft>, edit: (root: Content) => void) {
  const { content } = await current(call, p.taskId, p.revision);
  edit(content);
  return view(await call('PUT', draftPath(p.taskId), content, p.revision));
}
function updateScope(root: Content, position: number | null, edit: (target: Content) => void) {
  if (position === null) {
    edit(root);
    return;
  }
  const steps = draftSchema.array().parse(root.steps ?? []);
  const target = steps[position - 1];
  if (!target) throw new Error('Choose an existing TaskStep.');
  edit(target);
  root.steps = steps;
}
function attachment(root: Content, p: z.infer<typeof file>, content?: string) {
  updateScope(root, p.step, (target) => {
    const parent = p.purpose === 'solution' ? draftSchema.parse(target.answer ?? {}) : target;
    const key = p.purpose === 'solution' || p.step !== null ? 'files' : 'startingFiles';
    const files = z
      .array(z.object({ path: z.string(), content: z.string() }))
      .parse(parent[key] ?? []);
    const index = files.findIndex((f) => f.path === p.path);
    if (content === undefined) {
      if (index < 0) throw new Error('File not found in this scope.');
      files.splice(index, 1);
    } else if (index < 0) files.push({ path: p.path, content });
    else files[index] = { path: p.path, content };
    parent[key] = files;
    if (p.purpose === 'solution') target.answer = parent;
  });
}

async function editAttachment(call: Call, p: z.infer<typeof file>, content?: string) {
  const { taskId, revision } = await change(call, p, (root) => {
    attachment(root, p, content);
  });
  return { taskId, revision, step: p.step, purpose: p.purpose, path: p.path };
}

export function registerTasks(server: McpServer, call: Call) {
  server.registerTool(
    'create_task',
    {
      description:
        'Create a task in a task set with an empty private draft. Add instructions with put_task_step.',
      inputSchema: createTaskSchema,
    },
    (p) => tool(async () => view(await call('POST', '/tasks', p))),
  );
  server.registerTool(
    'get_task',
    {
      description: 'Read your entire private draft and revision, or a specific saved version.',
      annotations: { readOnlyHint: true },
      inputSchema: task.extend({ versionId: z.guid().optional() }),
    },
    (p) =>
      tool(async () => {
        if (!p.versionId) return view(await call('GET', draftPath(p.taskId)));
        const v = await call('GET', '/task-versions/' + p.versionId);
        z.object({ taskId: z.literal(p.taskId) }).parse(v);
        return v;
      }),
  );
  server.registerTool(
    'start_task_draft',
    {
      description:
        'Copy a saved task version to a new private draft. Existing drafts are protected.',
      inputSchema: task.extend({ versionId: z.guid() }),
    },
    (p) =>
      tool(async () =>
        view(await call('POST', draftPath(p.taskId), { fromVersionId: p.versionId }, '*')),
      ),
  );
  server.registerTool(
    'update_task',
    {
      description: 'Edit task name, tags or review mode. Instructions are edited in the draft.',
      inputSchema: editTaskSchema.extend(task.shape),
    },
    ({ taskId, ...input }) => tool(() => call('PATCH', '/tasks/' + taskId, input)),
  );
  server.registerTool(
    'delete_task',
    {
      description:
        'Permanently delete an unused task, subject to Goblet rules. Use archive for tasks with history.',
      annotations: { destructiveHint: true },
      inputSchema: task,
    },
    (p) => tool(() => call('DELETE', '/items/task/' + p.taskId)),
  );
  server.registerTool(
    'discard_task_draft',
    {
      description: 'Discard only the current private draft. Saved versions stay intact.',
      annotations: { destructiveHint: true },
      inputSchema: draft,
    },
    (p) => tool(() => call('DELETE', draftPath(p.taskId), undefined, p.revision)),
  );

  server.registerTool(
    'put_task_step',
    {
      description:
        'Add the next instruction or edit a step in your private draft. Omitted fields are preserved. Use set_rubric_draft to change grading criteria.',
      inputSchema: draft.extend({
        step,
        prompt: taskStepSchema.shape.prompt,
        session: z.int().positive().optional(),
        resetWorkspace: z.boolean().optional(),
        finalAnswer: z.string().optional(),
        reasoning: z.string().optional(),
        checks: z.array(z.record(z.string(), z.unknown())).optional(),
        required: z.boolean().optional(),
        weight: z.number().positive().optional(),
        stopOnFailure: z.boolean().optional(),
      }),
    },
    ({ taskId, revision, step: position, finalAnswer, ...fields }) =>
      tool(() =>
        change(call, { taskId, revision }, (root) => {
          const steps = draftSchema.array().parse(root.steps ?? []);
          if (position > steps.length + 1) throw new Error('Append the next step without gaps.');
          const row = draftSchema.parse({ ...steps[position - 1], ...fields });
          if (finalAnswer !== undefined)
            row.answer = { ...draftSchema.parse(row.answer ?? {}), finalAnswer };
          steps[position - 1] = row;
          root.steps = steps;
        }),
      ),
  );
  server.registerTool(
    'delete_task_step',
    {
      description:
        'Delete a step and its files and grading rules in your draft. Later steps shift up.',
      annotations: { destructiveHint: true },
      inputSchema: draft.extend({ step }),
    },
    (p) =>
      tool(() =>
        change(call, p, (root) => {
          const steps = draftSchema.array().parse(root.steps ?? []);
          if (!steps.splice(p.step - 1, 1).length) throw new Error('TaskStep not found.');
          root.steps = steps;
        }),
      ),
  );
  server.registerTool(
    'put_task_file',
    {
      description:
        'Attach or replace one UTF-8 input or reference file in a task or step. Supply its contents directly.',
      inputSchema: file.extend({ content: z.string() }),
    },
    (p) => tool(() => editAttachment(call, p, p.content)),
  );
  server.registerTool(
    'delete_task_file',
    {
      description: 'Remove a task or step file from the private draft.',
      annotations: { destructiveHint: true },
      inputSchema: file,
    },
    (p) => tool(() => editAttachment(call, p)),
  );
  server.registerTool(
    'delete_rubric',
    {
      description:
        'Remove the rubric from one scope of the private draft and preserve its deterministic checks. A step still needs a check or rubric before saving.',
      annotations: { destructiveHint: true },
      inputSchema: scope,
    },
    (p) =>
      tool(() =>
        change(call, p, (root) => {
          updateScope(root, p.step, (target) => {
            target.criteria = [];
            if (
              target.scoring &&
              typeof target.scoring === 'object' &&
              !Array.isArray(target.scoring) &&
              target.scoring.rule === 'weighted'
            )
              target.scoring = { ...target.scoring, rubricWeight: 0 };
          });
        }),
      ),
  );
}
