import { zipSync } from 'fflate';
import readExcel, { type Sheet } from 'read-excel-file/universal-single-thread';
import { SaxesParser } from 'saxes';
import { unpack } from './folders.js';
import { createTaskSchema } from './task.schema.js';
import { columns, type SheetName } from './workbook.js';
import { inspect, type Problem, refuse } from './versions.js';

function invalid(message: string): never {
  refuse([{ file: 'Workbook', field: 'Excel', message }]);
}

// The spreadsheet reader fills gaps between cells. Bound sparse coordinates before
// it allocates rows, and pass only entries checked by the folder ZIP size and CRC guard.
async function sheetsOf(data: Buffer) {
  const files = await unpack(data).catch(() =>
    invalid('Use a valid .xlsx file up to 10 MiB expanded.'),
  );
  const parts = new Map<string, Uint8Array>();
  let rowCount = 0;
  for (const file of files) {
    if (!/\.(xml|rels)$/.test(file.path)) continue;
    if (parts.has(file.path)) invalid('Duplicate workbook entry.');
    parts.set(file.path, file.data);
    const parser = new SaxesParser();
    parser.on('doctype', () => invalid('Use a workbook without document type declarations.'));
    parser.on('error', () => invalid('Invalid workbook XML.'));
    parser.on('opentag', ({ name, attributes }) => {
      const tag = name.split(':').at(-1);
      if (tag === 'f') invalid('Replace formulas with literal values.');
      if (tag !== 'row' && tag !== 'c') return;
      if (tag === 'row' && ++rowCount > 20000) invalid('Use at most 20,000 rows per workbook.');
      const address = attributes.r;
      if (!address) return;
      if (
        !/^(?:[A-Z]|A[A-Z])?[1-9]\d{0,4}$/.test(address) ||
        Number(address.replace(/^[A-Z]+/, '')) > 20000
      )
        invalid('Keep cells within the first 20,000 rows and 52 columns.');
    });
    parser.write(file.data.toString('utf8')).close();
  }
  try {
    return await readExcel(zipSync(Object.fromEntries(parts), { level: 0 }), { trim: false });
  } catch {
    return invalid('Supply a readable Excel workbook.');
  }
}

type Column = (typeof columns)[SheetName][number];
const numbers = new Set<Column>([
  'Step number',
  'Model calls',
  'Minutes',
  'Memory GB',
  'Tokens',
  'Session',
  'Weight',
  'Task weight',
  'Overall pass mark',
  'Pass mark',
  'Rubric weight',
  'Rubric pass mark',
]);
const flags = new Set<Column>(['Reset workspace', 'Required', 'Stop on failure']);
const lists = new Set<Column>([
  'Files',
  'Starting files',
  'Allowed domains',
  'Reference files',
  'Removed files',
  'Good replies',
  'Bad replies',
  'Paths',
  'Test files',
]);

function rowsOf(sheets: Sheet[], name: SheetName, problems: Problem[]) {
  const sheet = sheets.find((s) => s.sheet === name);
  if (!sheet) return invalid('Include the ' + name + ' sheet.');
  const [header = [], ...rows] = sheet.data;
  const names = columns[name];
  if (header.length !== names.length || names.some((h) => !header.includes(h)))
    return invalid('Use the original column headings on ' + name + '.');
  return rows.flatMap((row, i) => {
    if (!row.some((value) => value != null)) return [];
    const file = name + ' row ' + String(i + 2);
    const issue = (field: string, message: string) => problems.push({ file, field, message });
    if (row.length > names.length) issue('Columns', 'Remove values outside the headed columns.');
    function read(field: Column) {
      const value = row[header.indexOf(field)];
      if (value == null || value === '') return undefined;
      if (value instanceof Date) {
        issue(field, 'Use text, a number or a boolean.');
        return undefined;
      }
      if (flags.has(field)) {
        if (/^(true|false)$/i.test(String(value))) return String(value).toLowerCase() === 'true';
        issue(field, 'Use TRUE or FALSE.');
      }
      if (numbers.has(field)) {
        if (
          typeof value === 'number' ||
          (typeof value === 'string' && value.trim() && Number.isFinite(Number(value)))
        )
          return Number(value);
        issue(field, 'Use a number.');
      }
      return String(value);
    }
    function json(field: Column): unknown {
      const text = read(field);
      if (text == null) return undefined;
      try {
        const result: unknown = JSON.parse(String(text));
        if (lists.has(field) && !Array.isArray(result)) throw new Error();
        return result;
      } catch {
        issue(field, lists.has(field) ? 'Supply a JSON array.' : 'Supply a JSON value.');
        return undefined;
      }
    }
    const key = String(read('Task key') ?? '');
    const step = name === 'Tasks' ? undefined : read('Step number');
    if (!key) issue('Task key', 'Give a task key.');
    return [{ file, issue, key, step, read, json }];
  });
}
type Row = ReturnType<typeof rowsOf>[number];

function assessment({ read, json, issue }: Row) {
  const checks: unknown[] = [];
  const criteria: unknown[] = [];
  const rule = read('Scoring rule') ?? 'all_must_pass';
  const passMark = read('Pass mark');
  const rubricWeight = read('Rubric weight');
  if (rule === 'all_must_pass' && (passMark != null || rubricWeight != null))
    issue('Scoring rule', 'Choose weighted to set a scoring pass mark or rubric weight.');
  return {
    reasoning: read('Reasoning'),
    answer: {
      finalAnswer: read('Reference answer') ?? null,
      files: json('Reference files'),
      removedFiles: json('Removed files'),
      goodReplies: json('Good replies'),
      badReplies: json('Bad replies'),
    },
    passMark: read('Rubric pass mark'),
    scoring: rule === 'weighted' ? { rule, passMark, rubricWeight } : { rule },
    checks,
    criteria,
  };
}
function check({ read, json }: Row) {
  const type = read('Type');
  const equality = type === 'file_content_equals' || type === 'final_answer_equals';
  const expected =
    type === 'file_json_equals'
      ? json('Expected')
      : (read('Expected') ?? (equality ? '' : undefined));
  const fields = {
    name: read('Name'),
    type,
    weight: read('Weight'),
    required: read('Required'),
    path: read('Path'),
    expected,
    pattern: read('Pattern'),
    pointer: read('JSON pointer') ?? (type === 'file_json_equals' ? '' : undefined),
    paths: json('Paths'),
    command: read('Command'),
    test_files: json('Test files'),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

function stepOf(row: Row) {
  const { read, json } = row;
  return {
    prompt: read('Prompt'),
    session: read('Session'),
    resetWorkspace: read('Reset workspace'),
    files: json('Files'),
    limits: { steps: read('Model calls'), minutes: read('Minutes'), tokens: read('Tokens') },
    required: read('Required'),
    weight: read('Weight'),
    stopOnFailure: read('Stop on failure'),
    ...assessment(row),
  };
}
type Task = {
  row: Row;
  assessment: ReturnType<typeof assessment>;
  steps: Map<number, ReturnType<typeof stepOf>>;
  locations: Map<string, string>;
};

export async function readWorkbook(
  data: Buffer,
  taskSetId: string,
  gradingUrl: string,
  problems: Problem[],
) {
  const sheets = await sheetsOf(data);
  if (sheets.length !== 4) invalid('Include only Tasks, Steps, Checks and Criteria.');
  const tasks = new Map<string, Task>();
  for (const row of rowsOf(sheets, 'Tasks', problems)) {
    if (tasks.has(row.key)) row.issue('Task key', 'Repeated task key.');
    tasks.set(row.key, {
      row,
      assessment: assessment(row),
      steps: new Map(),
      locations: new Map(),
    });
  }
  if (!tasks.size) invalid('Include at least one task.');
  for (const name of ['Steps', 'Checks', 'Criteria'] as const) {
    for (const row of rowsOf(sheets, name, problems)) {
      const { key, step, issue, read } = row;
      const task = tasks.get(key);
      if (!task) {
        issue('Task key', 'No matching task on Tasks.');
        continue;
      }
      if (
        (name === 'Steps' || step != null) &&
        (typeof step !== 'number' || !Number.isSafeInteger(step) || step < 1)
      ) {
        issue('Step number', 'Give a positive whole step number.');
        continue;
      }
      const position = typeof step === 'number' ? step : undefined;
      const prefix = position ? 'steps.' + String(position - 1) : '';
      if (name === 'Steps' && position) {
        if (task.steps.has(position)) issue('Step number', 'Repeated step number.');
        task.steps.set(position, stepOf(row));
        task.locations.set(prefix, row.file);
        continue;
      }
      const target = position ? task.steps.get(position) : task.assessment;
      if (!target) {
        issue('Step number', 'No matching step on Steps.');
        continue;
      }
      const part = name === 'Checks' ? 'checks' : 'criteria';
      const path = (prefix ? prefix + '.' : '') + part + '.' + String(target[part].length);
      task.locations.set(path, row.file);
      if (name === 'Checks') target.checks.push(check(row));
      else
        target.criteria.push({
          id: read('ID'),
          text: read('Text'),
          weight: read('Weight'),
          required: read('Required'),
          passExample: read('Pass example'),
          failExample: read('Fail example'),
        });
    }
  }
  const parsed = [];
  for (const { row, steps, locations, assessment } of tasks.values()) {
    const { read, json, issue, key } = row;
    const meta = createTaskSchema.safeParse({
      key,
      name: read('Name'),
      taskSetId,
      reviewMode: read('Review mode'),
      tags: { focus: read('Focus') ?? '', measures: read('Measures') },
    });
    if (!meta.success)
      for (const fault of meta.error.issues) issue(fault.path.join('.'), fault.message);
    const ordered = [...steps.keys()].sort((a, b) => a - b);
    if (ordered.some((n, i) => n !== i + 1)) issue('Steps', 'Number steps consecutively from 1.');
    const issues: Problem[] = [];
    const content = await inspect(
      {
        ...assessment,
        steps: ordered.map((n) => steps.get(n)),
        startingFiles: json('Starting files'),
        networkPolicy: read('Network'),
        allowedDomains: json('Allowed domains'),
        limits: {
          steps: read('Model calls'),
          minutes: read('Minutes'),
          memoryGb: read('Memory GB'),
        },
        taskWeight: read('Task weight'),
        overallPassMark: read('Overall pass mark'),
      },
      gradingUrl,
      issues,
      meta.data?.tags.measures,
    );
    for (const { field, message } of issues) {
      const path = field.split('.');
      const rest: string[] = [];
      while (path.length && !locations.has(path.join('.'))) rest.unshift(path.pop() ?? '');
      problems.push({
        file: locations.get(path.join('.')) ?? row.file,
        field: rest.join('.') || field,
        message,
      });
    }
    if (meta.success && content) parsed.push({ meta: meta.data, content });
  }
  return parsed;
}
