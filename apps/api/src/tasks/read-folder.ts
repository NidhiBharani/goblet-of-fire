import { parseDocument } from 'yaml';
import { z } from 'zod';
import { newTaskSchema } from './task.schema.js';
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
  agents: Map<string, string>,
  gradingUrl: string,
  problems: Problem[],
) {
  const data = record(yaml(files, problems));
  const issue = (file: string, field: string, message: string) =>
    problems.push({ file, field, message });
  if (data.key !== key) issue('task.yaml', 'key', 'Use the folder name as the key.');
  const meta = newTaskSchema.safeParse({
    key,
    name: data.name,
    agentId: agents.get(String(data.agent)),
    tags: data.tags,
    reviewMode: data.review_mode,
  });
  if (!meta.success)
    for (const fault of meta.error.issues)
      issue(
        'task.yaml',
        fault.path.join('.').replace('agentId', 'agent'),
        fault.path[0] === 'agentId'
          ? typeof data.agent === 'string'
            ? 'Unknown agent “' + data.agent + '”.'
            : 'Give an agent name.'
          : fault.message,
      );
  const under = (prefix: string) =>
    [...files]
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, content]) => ({ path: path.slice(prefix.length), content }));
  const names = [...files.keys()].filter((n) => /^session_\d+\.md$/.test(n));
  if (names.length && files.has('prompt.md'))
    issue('prompt.md', 'sessions', 'Choose one prompt or numbered sessions.');
  const prompts = names.length
    ? names.map((_, i) => 'session_' + String(i + 1) + '.md')
    : ['prompt.md'];
  const sessions = prompts.map((file) => {
    const prompt = files.get(file)?.trim();
    if (!prompt) issue(file, 'prompt', 'Give a prompt.');
    return { prompt: prompt || 'Missing' };
  });
  function mapping(field: string) {
    const value = fields.optional().safeParse(data[field]);
    if (!value.success) issue('task.yaml', field, 'Supply a mapping.');
    return value.data ?? {};
  }
  const limits = mapping('limits');
  const network = mapping('network');
  if (data.checks !== undefined && !Array.isArray(data.checks))
    issue('task.yaml', 'checks', 'Supply a list of checks.');
  const scoring = record(data.scoring);
  const checks = list(data.checks).map((raw, i) => {
    const x = record(raw);
    if (x.type !== 'unit_tests') return x;
    return {
      ...x,
      test_files: list(x.test_files).map((item) => {
        const path = z.string().safeParse(item).data ?? '';
        const file = 'graders/' + path;
        if (!files.has(file)) issue(file, `checks.${String(i)}.test_files`, 'Missing test file.');
        return { path, content: files.get(file) ?? '' };
      }),
    };
  });
  const content = await inspect(
    {
      sessions,
      startingFiles: under('files/'),
      networkPolicy: network.policy,
      allowedDomains: network.allowed_domains,
      limits: { steps: limits.steps, minutes: limits.minutes, memoryGb: limits.memory_gb },
      reasoning: data.reasoning,
      checks,
      criteria: data.criteria,
      passMark: data.pass_mark,
      scoring:
        scoring.rule === 'weighted'
          ? {
              rule: scoring.rule,
              passMark: scoring.pass_mark ?? scoring.passMark,
              rubricWeight: scoring.rubric_weight ?? scoring.rubricWeight,
            }
          : data.scoring,
      answer: {
        finalAnswer: files.get('solution/answer.md')?.trimEnd() ?? null,
        files: under('solution/files/'),
        removedFiles: files.get('solution/removed.txt')?.split(/\r?\n/).filter(Boolean) ?? [],
        goodReplies: under('replies/good/').map((x) => x.content),
        badReplies: under('replies/bad/').map((x) => x.content),
      },
    },
    gradingUrl,
    problems,
  );
  for (const problem of problems) {
    if (['limits.steps', 'limits.minutes'].includes(problem.field)) {
      const value = limits[problem.field.slice(7)];
      problem.message = 'Must be a whole number above zero. Found “' + String(value) + '”.';
    }
  }
  if (meta.success && content) return { meta: meta.data, content };
  return undefined;
}
