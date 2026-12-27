import { networkPolicyNames, type TaskVersionAnswer } from '@goblet/api/task';
import { inWords } from '../ui/words';
import { checkTypeNames } from './check-types';
import type { Editor } from './draft';

export const parts = ['question', 'reasoning', 'answer', 'criteria', 'checks'] as const;
export type Part = (typeof parts)[number];
type Content = TaskVersionAnswer | Editor;

const limitNames = { steps: 'Steps', minutes: 'Minutes', memoryGb: 'Memory (GB)' } as const;

const places: Record<string, [all: string, one?: string]> = {
  sessions: ['Prompt', 'Session'],
  checks: ['Graders', 'Grader'],
  criteria: ['Criteria', 'Criterion'],
  answer: ['Reference solution'],
  scoring: ['Pass condition'],
};
/** The place of a problem as the editor names it: "checks.1.name" is "Grader 2, name". */
export function placeOf(field: string): string {
  const [first = '', ...rest] = field.split('.');
  const words = (key: string) => key.replace(/[A-Z]/g, ' $&').replaceAll('_', ' ').toLowerCase();
  const [all, one] = places[first] ?? [inWords(words(first))];
  const numbered = one !== undefined && /^\d+$/.test(rest[0] ?? '');
  const start = numbered ? `${one} ${String(Number(rest.shift()) + 1)}` : all;
  return [
    start,
    ...rest.map((key) => (/^\d+$/.test(key) ? String(Number(key) + 1) : words(key))),
  ].join(', ');
}

function files(items: { path: string; content: string }[]): string[] {
  return items.map((f) => f.path + '\n' + f.content.trimEnd());
}
function weightOf({ weight, required }: { weight: number | ''; required: boolean }): string {
  return (weight === 1 ? '' : ', weight ' + String(weight)) + (required ? ', required' : '');
}
function valueOf(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function question(t: Content): string[] {
  const several = t.sessions.length > 1;
  return [
    ...t.sessions.map((s, i) => (several ? `Session ${String(i + 1)}: ` : '') + s.prompt),
    ...files(t.startingFiles),
    'Network policy: ' + [networkPolicyNames[t.networkPolicy], ...t.allowedDomains].join(', '),
    ...(['steps', 'minutes', 'memoryGb'] as const).flatMap((key) => {
      const limit = t.limits[key];
      return limit == null || limit === '' ? [] : [limitNames[key] + ': ' + String(limit)];
    }),
  ];
}
function answer({ answer: a }: Content): string[] {
  if (!a) return ['Answers are hidden'];
  return [
    a.finalAnswer ?? '',
    ...files(a.files),
    ...a.removedFiles.map((path) => 'Remove ' + path),
    ...a.goodReplies.map((reply) => 'Good reply: ' + reply.trimEnd()),
    ...a.badReplies.map((reply) => 'Bad reply: ' + reply.trimEnd()),
  ];
}
function criteria({ criteria: all, passMark, scoring }: Content): string[] {
  return [
    ...all.flatMap((c, i) => [
      `${String(i + 1)}. ${c.text}${weightOf(c)}`,
      c.passExample ? 'Pass example: ' + c.passExample : '',
      c.failExample ? 'Fail example: ' + c.failExample : '',
    ]),
    all.length ? `Pass mark ${String(passMark)}%` : 'No rubric',
    scoring.rule === 'weighted'
      ? `Weighted score, pass mark ${String(scoring.passMark)}%, rubric weight ${String(scoring.rubricWeight)}`
      : 'All graders pass',
  ];
}
function check(c: Content['checks'][number]): string {
  const target = [
    c.path,
    c.pointer,
    c.paths?.join(', '),
    c.pattern,
    c.expected == null && c.type !== 'file_json_equals' ? '' : valueOf(c.expected),
    c.command,
    ...files(c.test_files ?? []),
  ];
  return `${[c.name + ': ' + checkTypeNames[c.type], ...target].filter(Boolean).join(', ')}${weightOf(c)}`;
}

/** One part of a task as text, for two versions side by side. The same content gives the same text. */
export function describe(t: Content, part: Part): string {
  const lines = {
    question: () => question(t),
    reasoning: () => [t.reasoning],
    answer: () => answer(t),
    criteria: () => criteria(t),
    checks: () => t.checks.map(check),
  }[part]();
  return lines.filter(Boolean).join('\n') || 'None';
}
