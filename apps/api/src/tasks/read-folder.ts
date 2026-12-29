import { parseDocument } from 'yaml';
import { z } from 'zod';
import { createTaskSchema } from './task.schema.js';
import { inspect, type Problem } from './versions.js';

const fields = z.record(z.string(), z.unknown());
function record(input: unknown) {
  return fields.safeParse(input).data ?? {};
}
function list(input: unknown) {
  return z.array(z.unknown()).safeParse(input).data ?? [];
}
function yaml(files: Map<string, string>, problems: Problem[]) {
  try {
    const doc = parseDocument(files.get('task.yaml') ?? '');
    if (doc.errors.length || doc.warnings.length) throw new Error();
    return fields.parse(doc.toJS({ maxAliasCount: 0 }));
  } catch {
    problems.push({
      file: 'task.yaml',
      field: 'document',
      message: 'Supply a valid YAML mapping.',
    });
    return {};
  }
}
export async function readTaskFolder(
  key: string,
  files: Map<string, string>,
  taskSetId: string,
  gradingUrl: string,
  problems: Problem[],
) {
  const data = record(yaml(files, problems));
  const issue = (file: string, field: string, message: string) =>
    problems.push({ file, field, message });
  if (data.key !== key) issue('task.yaml', 'key', 'Use the folder name as the key.');
  const meta = createTaskSchema.safeParse({
    key,
    name: data.name,
    taskSetId,
    tags: data.tags,
    reviewMode: data.review_mode,
  });
  if (!meta.success)
    for (const fault of meta.error.issues) issue('task.yaml', fault.path.join('.'), fault.message);
  const under = (prefix: string) =>
    [...files]
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, content]) => ({ path: path.slice(prefix.length), content }));
  function mapping(field: string) {
    const value = fields.optional().safeParse(data[field]);
    if (!value.success) issue('task.yaml', field, 'Supply a mapping.');
    return value.data ?? {};
  }
  function assessment(source: Record<string, unknown>, prefix: string, field: string) {
    if (source.checks !== undefined && !Array.isArray(source.checks))
      issue('task.yaml', field + 'checks', 'Supply a list of checks.');
    const scoring = record(source.scoring);
    const checks = list(source.checks).map((raw, i) => {
      const x = record(raw);
      if (x.type !== 'unit_tests') return x;
      return {
        ...x,
        test_files: list(x.test_files).map((item) => {
          const path = z.string().safeParse(item).data ?? '';
          const file = prefix + 'graders/' + path;
          if (!files.has(file))
            issue(file, field + `checks.${String(i)}.test_files`, 'Missing test file.');
          return { path, content: files.get(file) ?? '' };
        }),
      };
    });
    return {
      reasoning: source.reasoning,
      checks,
      criteria: source.criteria,
      passMark: source.pass_mark,
      scoring:
        scoring.rule === 'weighted'
          ? {
              rule: scoring.rule,
              passMark: scoring.pass_mark ?? scoring.passMark,
              rubricWeight: scoring.rubric_weight ?? scoring.rubricWeight,
            }
          : source.scoring,
      answer: {
        finalAnswer: files.get(prefix + 'solution/answer.md')?.trimEnd() ?? null,
        files: under(prefix + 'solution/files/'),
        removedFiles:
          files
            .get(prefix + 'solution/removed.txt')
            ?.split(/\r?\n/)
            .filter(Boolean) ?? [],
        goodReplies: under(prefix + 'replies/good/').map((x) => x.content),
        badReplies: under(prefix + 'replies/bad/').map((x) => x.content),
      },
    };
  }
  const limits = mapping('limits');
  const network = mapping('network');
  const single = data.steps === undefined;
  if (!single && files.has('prompt.md')) issue('prompt.md', 'steps', 'Use steps or one prompt.md.');
  const steps = (single ? [data] : list(data.steps)).map((raw, index) => {
    const source = record(raw);
    const prefix = single ? '' : 'steps/' + String(index + 1) + '/';
    const field = single ? '' : 'steps.' + String(index) + '.';
    const file = prefix + 'prompt.md';
    const prompt = source.prompt ?? files.get(file)?.trim();
    if (!prompt) issue(file, field + 'prompt', 'Give a prompt.');
    if (source.prompt !== undefined && files.has(file))
      issue(file, field + 'prompt', 'Give the prompt only once.');
    return {
      prompt: prompt ?? 'Missing',
      session: source.session,
      resetWorkspace: source.reset_workspace,
      files: single ? [] : under(prefix + 'files/'),
      limits: single ? undefined : source.limits,
      weight: source.weight,
      required: source.required,
      stopOnFailure: source.stop_on_failure,
      ...assessment(source, prefix, field),
    };
  });
  const content = await inspect(
    {
      steps,
      startingFiles: under('files/'),
      networkPolicy: network.policy,
      allowedDomains: network.allowed_domains,
      limits: { steps: limits.steps, minutes: limits.minutes, memoryGb: limits.memory_gb },
      taskWeight: data.task_weight,
      overallPassMark: data.overall_pass_mark,
      ...(single ? {} : assessment(data, '', '')),
    },
    gradingUrl,
    problems,
    meta.data?.tags.measures,
  );
  for (const problem of problems) {
    if (single) problem.field = problem.field.replace(/^steps\.0\./, '');
    if (['limits.steps', 'limits.minutes'].includes(problem.field)) {
      const value = limits[problem.field.slice(7)];
      problem.message = 'Must be a whole number above zero. Found “' + String(value) + '”.';
    }
  }
  if (meta.success && content) return { meta: meta.data, content };
  return undefined;
}
