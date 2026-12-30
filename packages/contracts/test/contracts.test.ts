import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, test } from 'vitest';
import * as contracts from '../generated/index.js';

/** Each file is read by eval/contracts/tests/test_contracts.py too, so the outcomes must agree. */
interface Examples {
  valid: Record<string, unknown>;
  invalid: Record<string, Mistake>;
}

/** What to replace, add or remove in the first valid example, and what a refusal must name. */
interface Mistake {
  /** A JSON Pointer. Empty for the whole example. */
  path: string;
  value?: unknown;
  remove?: true;
  fault: string;
}

const parsers: Record<string, (value: unknown) => unknown> = {
  TrialSpec: contracts.parseTrialSpec,
  TraceEvent: contracts.parseTraceEvent,
  ExitCode: contracts.parseExitCode,
  GradeRequest: contracts.parseGradeRequest,
  GradeResult: contracts.parseGradeResult,
  JudgeMarksRequest: contracts.parseJudgeMarksRequest,
  ComparisonRequest: contracts.parseComparisonRequest,
  ComparisonResult: contracts.parseComparisonResult,
  SampleSizeRequest: contracts.parseSampleSizeRequest,
  SampleSizeResult: contracts.parseSampleSizeResult,
  StatisticalCalibrationRequest: contracts.parseStatisticalCalibrationRequest,
  StatisticalCalibrationResult: contracts.parseStatisticalCalibrationResult,
  TrialOutput: contracts.parseTrialOutput,
  GatewayError: contracts.parseGatewayError,
  HarnessManifest: contracts.parseHarnessManifest,
};

const files = [
  'TrialSpec',
  // Every trace event in docs/prd/rules.md.
  'TraceEvent/session_started',
  'TraceEvent/task_step_skipped',
  'TraceEvent/task_step_ended',
  'TraceEvent/task_step_started',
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
  'JudgeMarksRequest',
  'ComparisonRequest',
  'ComparisonResult',
  'SampleSizeRequest',
  'SampleSizeResult',
  'StatisticalCalibrationRequest',
  'StatisticalCalibrationResult',
  'TrialOutput',
  'GatewayError',
  'HarnessManifest',
];

const isExamples = new Ajv2020().compile<Examples>({
  type: 'object',
  required: ['valid', 'invalid'],
  additionalProperties: false,
  properties: {
    valid: { type: 'object', minProperties: 1 },
    invalid: {
      type: 'object',
      minProperties: 1,
      additionalProperties: {
        type: 'object',
        required: ['path', 'fault'],
        oneOf: [{ required: ['value'] }, { required: ['remove'] }],
        additionalProperties: false,
        properties: {
          path: { type: 'string', pattern: '^(/[^/~]+)*$' },
          value: {},
          remove: { const: true },
          fault: { type: 'string', minLength: 1 },
        },
      },
    },
  },
});

function readExamples(file: string): Examples {
  const text = readFileSync(new URL(`../examples/${file}.json`, import.meta.url), 'utf8');
  const examples: unknown = JSON.parse(text);
  if (!isExamples(examples)) throw new Error(`${file}.json is not a set of examples`);
  return examples;
}

/** A copy of the example with the mistake made in it. */
function makeInvalid(example: unknown, mistake: Mistake): unknown {
  const keys = mistake.path.split('/').slice(1);
  const last = keys.pop();
  if (last === undefined) return mistake.value;
  const changed = structuredClone(example);
  let parent = changed;
  for (const key of keys) parent = isContainer(parent) ? parent[key] : undefined;
  if (!isContainer(parent)) throw new Error(`Nothing holds ${mistake.path}`);
  if (!mistake.remove) parent[last] = mistake.value;
  else if (Array.isArray(parent)) parent.splice(Number(last), 1);
  else Reflect.deleteProperty(parent, last);
  return changed;
}

/** An object, or a list with its positions as keys. */
function isContainer(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

describe.each(files)('%s', (file) => {
  const parse = parsers[file.split('/')[0] ?? ''];
  if (!parse) throw new Error(`No contract for ${file}`);
  const { valid, invalid } = readExamples(file);
  const [first] = Object.values(valid);

  test.each(Object.entries(valid))('accepts %s', (_, example) => {
    expect(parse(example)).toEqual(example);
  });

  test.each(Object.entries(invalid))('refuses %s', (_, mistake) => {
    expect(() => parse(makeInvalid(first, mistake))).toThrow(mistake.fault);
  });
});

test('checks a part of a contract by itself, with the rules the contract has for it', () => {
  const file = { path: 'orders/today.csv', content: 'order,amount\n' };
  expect(contracts.isStartingFile(file)).toBe(true);
  expect(contracts.parseStartingFile(file)).toEqual(file);

  const outside = { ...file, path: '../today.csv' };
  expect(contracts.isStartingFile(outside)).toBe(false);
  expect(() => contracts.parseStartingFile(outside)).toThrow('Not a valid StartingFile. /path');
});

test('names the exit codes', () => {
  expect(contracts.ExitCode).toEqual({
    finished: 0,
    budget_reached: 10,
    harness_error: 20,
    cancelled: 143,
  });
});
