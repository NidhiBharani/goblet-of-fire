import type { AppliedChange, ReviewDetail } from '@goblet/api/reviews';
import type { TaskDraftAnswer } from '@goblet/api/task';
import type { RequestedChange } from './review';

type Part = AppliedChange['part'];
const fields = {
  question: ['startingFiles', 'networkPolicy', 'allowedDomains', 'limits'],
  reasoning: ['reasoning'],
  answer: ['answer'],
  checks: ['checks', 'taskWeight', 'overallPassMark'],
  criteria: ['criteria', 'passMark', 'scoring'],
} as const satisfies Record<Part, readonly string[]>;

function partOf(content: TaskDraftAnswer['content'] | ReviewDetail['task'], part: Part) {
  const keys =
    part === 'question'
      ? ['prompt', 'session', 'resetWorkspace', 'files', 'limits']
      : part === 'checks'
        ? ['checks', 'weight', 'required', 'stopOnFailure']
        : fields[part];
  const steps = Array.isArray(content?.steps) ? content.steps : [];
  return [
    ...fields[part].map((key) => content?.[key]),
    ...steps.map((step) => {
      const record = new Map<string, unknown>(
        step && typeof step === 'object' ? Object.entries(step) : [],
      );
      return keys.map((key) => record.get(key));
    }),
  ];
}
function holdsText(value: unknown, text: string): boolean {
  if (typeof value === 'string') return value.includes(text);
  return (
    !!value && typeof value === 'object' && Object.values(value).some((v) => holdsText(v, text))
  );
}
/** Reads back a text replacement, only where the text around it still matches. */
function replacement(before: unknown, after: unknown, old: string): string | undefined {
  if (typeof before === 'string' && typeof after === 'string' && old && before !== after) {
    const at = before.indexOf(old);
    if (at < 0) return;
    const prefix = before.slice(0, at),
      suffix = before.slice(at + old.length);
    if (
      after.startsWith(prefix) &&
      after.endsWith(suffix) &&
      after.length >= prefix.length + suffix.length
    )
      return after.slice(prefix.length, after.length - suffix.length);
  }
  if (before && after && typeof before === 'object' && typeof after === 'object') {
    const saved = new Map<string, unknown>(Object.entries(after));
    for (const [key, value] of Object.entries(before)) {
      const text = replacement(value, saved.get(key), old);
      if (text !== undefined) return text;
    }
  }
  return undefined;
}

/**
 * The text each requested change has in the draft, by the change's path. Two changes can be about
 * the same words, so what the author applied says which of them a text belongs to.
 */
export function appliedTexts(
  task: ReviewDetail['task'],
  draft: TaskDraftAnswer['content'],
  changes: RequestedChange[],
  applied: AppliedChange[],
): Map<string, string> {
  const texts = new Map<string, string>();
  for (const { path, suggestion } of changes) {
    if (!suggestion) continue;
    const { part, old } = suggestion;
    const before = partOf(task, part),
      after = partOf(draft, part);
    const own = applied.findLast((a) => a.path === path);
    // A change of a whole part is written as JSON, which no text of the part contains.
    const stands =
      own &&
      (holdsText(before, own.old)
        ? own.new
          ? holdsText(after, own.new)
          : !holdsText(after, own.old)
        : JSON.stringify(before) !== JSON.stringify(after));
    const taken = applied.some(
      (a) => a.path !== path && a.part === part && (a.old.includes(old) || old.includes(a.old)),
    );
    const text = stands ? own.new : taken ? undefined : replacement(before, after, old);
    if (text !== undefined) texts.set(path, text);
  }
  return texts;
}
