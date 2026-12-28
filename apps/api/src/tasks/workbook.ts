import writeExcel, { type Row } from 'write-excel-file/node';
import { editorSchema, type Assessment } from './editor.schema.js';
import { refuse } from './versions.js';

const assessmentColumns = [
  'Reasoning',
  'Reference answer',
  'Reference files',
  'Removed files',
  'Good replies',
  'Bad replies',
  'Rubric pass mark',
  'Scoring rule',
  'Pass mark',
  'Rubric weight',
] as const;
export const columns = {
  Tasks: [
    'Task key',
    'Name',
    'Focus',
    'Measures',
    'Review mode',
    'Network',
    'Allowed domains',
    'Starting files',
    'Model calls',
    'Minutes',
    'Memory GB',
    'Task weight',
    'Overall pass mark',
    ...assessmentColumns,
  ],
  Steps: [
    'Task key',
    'Step number',
    'Prompt',
    'Session',
    'Reset workspace',
    'Files',
    'Model calls',
    'Tokens',
    'Minutes',
    'Weight',
    'Required',
    'Stop on failure',
    ...assessmentColumns,
  ],
  Checks: [
    'Task key',
    'Step number',
    'Name',
    'Type',
    'Weight',
    'Required',
    'Path',
    'Expected',
    'Pattern',
    'JSON pointer',
    'Paths',
    'Command',
    'Test files',
  ],
  Criteria: [
    'Task key',
    'Step number',
    'ID',
    'Text',
    'Weight',
    'Required',
    'Pass example',
    'Fail example',
  ],
} as const;
export type SheetName = keyof typeof columns;
type Input = {
  key: string;
  name: string;
  focus: string;
  measures: string;
  reviewMode: string;
  content: unknown;
};

function values(list: unknown[] | undefined) {
  return list?.length ? JSON.stringify(list) : null;
}

export async function workbook(tasks: Input[]) {
  const sheets: Record<SheetName, Row[]> = { Tasks: [], Steps: [], Checks: [], Criteria: [] };
  for (const { key, name, focus, measures, reviewMode, content } of tasks) {
    const parsed = editorSchema.safeParse(content);
    if (!parsed.success)
      refuse([
        {
          file: key,
          field: 'Draft',
          message: 'Correct this draft in the editor before downloading.',
        },
      ]);
    const task = parsed.data;
    function assessment(a: Assessment, step: number | null) {
      for (const c of a.checks)
        sheets.Checks.push([
          key,
          step,
          c.name,
          c.type,
          c.weight,
          c.required,
          c.path,
          c.type === 'file_json_equals'
            ? JSON.stringify(c.expected)
            : typeof c.expected === 'string'
              ? c.expected
              : null,
          c.pattern,
          c.pointer,
          c.paths ? JSON.stringify(c.paths) : null,
          c.command,
          values(c.test_files),
        ]);
      for (const c of a.criteria)
        sheets.Criteria.push([
          key,
          step,
          c.id,
          c.text,
          c.weight,
          c.required,
          c.passExample,
          c.failExample,
        ]);
      const { answer, scoring } = a;
      const weighted = scoring.rule === 'weighted' ? scoring : undefined;
      return [
        a.reasoning,
        answer.finalAnswer,
        values(answer.files),
        values(answer.removedFiles),
        values(answer.goodReplies),
        values(answer.badReplies),
        a.passMark,
        scoring.rule,
        weighted?.passMark,
        weighted?.rubricWeight,
      ];
    }
    sheets.Tasks.push([
      key,
      name,
      focus,
      measures,
      reviewMode,
      task.networkPolicy,
      values(task.allowedDomains),
      values(task.startingFiles),
      task.limits.steps,
      task.limits.minutes,
      task.limits.memoryGb,
      task.taskWeight,
      task.overallPassMark,
      ...assessment(task, null),
    ]);
    for (const [i, step] of task.steps.entries())
      sheets.Steps.push([
        key,
        i + 1,
        step.prompt,
        step.session,
        step.resetWorkspace,
        values(step.files),
        step.limits.steps,
        step.limits.tokens,
        step.limits.minutes,
        step.weight,
        step.required,
        step.stopOnFailure,
        ...assessment(step, i + 1),
      ]);
  }
  const names: SheetName[] = ['Tasks', 'Steps', 'Checks', 'Criteria'];
  return writeExcel(
    names.map((sheet) => {
      const header = columns[sheet];
      const rows = sheets[sheet];
      for (const [i, row] of rows.entries()) {
        for (const [j, value] of row.entries()) {
          if (typeof value === 'string' && value.length > 32767)
            refuse([
              {
                file: sheet + ' row ' + String(i + 2),
                field: header[j] ?? '',
                message: 'Excel allows at most 32,767 characters per cell.',
              },
            ]);
        }
      }
      const titles: Row = header.map((value) => ({
        value,
        fontWeight: 'bold',
        backgroundColor: '#5146E5',
        textColor: '#FFFFFF',
        height: 24,
      }));
      return {
        sheet,
        stickyRowsCount: 1,
        stickyColumnsCount: sheet === 'Tasks' ? 1 : 2,
        autoFilter: {
          from: { row: 1, column: 1 },
          to: { row: rows.length + 1, column: header.length },
        },
        columns: header.map((h) => ({
          width:
            /answer|files|replies|example|Name|Prompt|Reasoning|Text|Expected|Pattern|Command|Type/i.test(
              h,
            )
              ? 42
              : Math.max(h.length + 7, 16),
        })),
        data: [titles, ...rows],
      };
    }),
  ).toBuffer();
}
