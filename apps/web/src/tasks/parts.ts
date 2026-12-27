import type { TaskVersionAnswer } from '@goblet/api/task';
import type { Editor } from './draft';
import { checkTypeNames } from './check-types';

export const parts = ['question', 'reasoning', 'answer', 'criteria', 'checks'] as const;
export type Part = (typeof parts)[number];
function files(items: { path: string; content: string }[]) {
  return items.map((f) => f.path + '\n' + f.content).join('\n');
}
export function describe(t: TaskVersionAnswer | Editor, part: Part): string {
  switch (part) {
    case 'question':
      return [
        ...t.sessions.map((s, i) => 'Session ' + String(i + 1) + ' · ' + s.prompt),
        files(t.startingFiles),
        t.networkPolicy.replaceAll('_', ' ') + ' ' + t.allowedDomains.join(', '),
        ...Object.entries(t.limits)
          .filter(([, v]) => v != null)
          .map(([k, v]) => k + ' ' + String(v)),
      ]
        .filter(Boolean)
        .join('\n');
    case 'reasoning':
      return t.reasoning || 'None';
    case 'answer':
      return t.answer
        ? [
            t.answer.finalAnswer,
            files(t.answer.files),
            ...t.answer.removedFiles.map((x) => 'Remove ' + x),
            ...t.answer.goodReplies.map((x) => 'Good · ' + x),
            ...t.answer.badReplies.map((x) => 'Bad · ' + x),
          ]
            .filter(Boolean)
            .join('\n') || 'None'
        : 'Answers are hidden';
    case 'criteria':
      return [
        ...t.criteria.map((c) =>
          [
            c.text + ' · Weight ' + String(c.weight) + (c.required ? ' · Required' : ''),
            c.passExample && 'Pass · ' + c.passExample,
            c.failExample && 'Fail · ' + c.failExample,
          ]
            .filter(Boolean)
            .join('\n'),
        ),
        t.criteria.length ? 'Pass mark ' + String(t.passMark) + '%' : 'No rubric',
        t.scoring.rule === 'weighted'
          ? 'Weighted · ' +
            String(t.scoring.passMark) +
            '% · Rubric weight ' +
            String(t.scoring.rubricWeight)
          : 'All graders pass',
      ].join('\n');
    case 'checks':
      return (
        t.checks
          .map((c) =>
            [
              c.name + ' · ' + checkTypeNames[c.type],
              c.path,
              c.pointer,
              c.paths?.join(', '),
              c.pattern ??
                (c.expected != null || c.type === 'file_json_equals'
                  ? JSON.stringify(c.expected)
                  : ''),
              c.command,
              c.test_files && files(c.test_files),
              'Weight ' + String(c.weight) + (c.required ? ' · Required' : ''),
            ]
              .filter(Boolean)
              .join(' · '),
          )
          .join('\n') || 'None'
      );
  }
}
