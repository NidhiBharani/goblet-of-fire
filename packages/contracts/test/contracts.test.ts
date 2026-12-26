import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import * as contracts from '../generated/index.js';

/** Each file is read by python/contracts/tests/test_contracts.py too, so the outcomes must agree. */
interface Examples {
  valid: Record<string, unknown>;
  invalid: Record<string, Mistake>;
}

/** The first valid example with one thing wrong, or a whole value, and what a refusal must name. */
interface Mistake {
  value?: unknown;
  change?: object;
  remove?: string;
  fault: string;
}

const parsers: Record<string, (value: unknown) => unknown> = {
  TrialSpec: contracts.parseTrialSpec,
  TraceEvent: contracts.parseTraceEvent,
  ExitCode: contracts.parseExitCode,
  GradeRequest: contracts.parseGradeRequest,
  GradeResult: contracts.parseGradeResult,
};

const files = [
  'TrialSpec',
  // Every trace event in docs/prd/rules.md.
  'TraceEvent/session_started',
  'TraceEvent/session_ended',
  'TraceEvent/message',
  'TraceEvent/model_call',
  'TraceEvent/tool_call',
  'TraceEvent/tool_result',
  'TraceEvent/memory_loaded',
  'TraceEvent/memory_written',
  'TraceEvent/skill_offered',
  'TraceEvent/skill_used',
  'TraceEvent/limit_reached',
  'TraceEvent/error',
  'ExitCode',
  'GradeRequest',
  'GradeResult',
];

function readExamples(file: string): Examples {
  const text = readFileSync(new URL(`../examples/${file}.json`, import.meta.url), 'utf8');
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- this package's own file
  return JSON.parse(text) as Examples;
}

function makeInvalid(valid: Examples['valid'], { value, change, remove }: Mistake): unknown {
  if (value !== undefined) return value;
  const [first] = Object.values(valid);
  if (typeof first !== 'object') throw new Error('Only an object can have a field changed');
  const fields = Object.entries({ ...first, ...change });
  return Object.fromEntries(fields.filter(([field]) => field !== remove));
}

describe.each(files)('%s', (file) => {
  const parse = parsers[file.split('/')[0] ?? ''];
  if (!parse) throw new Error(`No contract for ${file}`);
  const { valid, invalid } = readExamples(file);

  test.each(Object.entries(valid))('accepts %s', (_, example) => {
    expect(parse(example)).toEqual(example);
  });

  test.each(Object.entries(invalid))('refuses %s', (_, mistake) => {
    expect(() => parse(makeInvalid(valid, mistake))).toThrow(mistake.fault);
  });
});

test('names the exit codes', () => {
  expect(contracts.ExitCode).toEqual({ finished: 0, budget_reached: 10, harness_error: 20 });
});
