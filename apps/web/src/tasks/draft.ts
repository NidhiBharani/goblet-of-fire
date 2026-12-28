import { checkTypeSchema, taskStepSchema, versionContent, type CheckType } from '@goblet/api/task';
import { z } from 'zod';

// Private drafts can contain unfinished paths, prompts and checks.
const file = z.object({ path: z.string(), content: z.string() });
const number = z.union([z.number(), z.literal('')]);
const check = z.object({
  type: checkTypeSchema,
  name: z.string(),
  weight: number.default(1),
  required: z.boolean().default(false),
  path: z.string().optional(),
  paths: z.array(z.string()).optional(),
  command: z.string().optional(),
  test_files: file.array().optional(),
  pattern: z.string().optional(),
  pointer: z.string().optional(),
  expected: z.json().optional(),
});
const assessment = z.object({
  reasoning: z.string().default(''),
  answer: versionContent.shape.answer
    .unwrap()
    .extend({ files: file.array().default([]) })
    .prefault({}),
  checks: check.array().default([]),
  criteria: versionContent.shape.criteria
    .unwrap()
    .element.extend({ text: z.string(), weight: number })
    .array()
    .default([]),
  scoring: z
    .union([
      z.object({ rule: z.literal('all_must_pass') }),
      z.object({ rule: z.literal('weighted'), passMark: number, rubricWeight: number }),
    ])
    .default({ rule: 'all_must_pass' }),
  passMark: number.default(80),
});
export type Assessment = z.infer<typeof assessment>;
const limits = z.object({ steps: number.nullish(), minutes: number.nullish() });
export const editorStep = taskStepSchema.extend({
  ...assessment.shape,
  prompt: z.string().default(''),
  weight: number.default(1),
  files: file.array().default([]),
  limits: limits.extend({ tokens: number.nullish() }).default({}),
});
export const editorSchema = versionContent.extend({
  ...assessment.shape,
  steps: editorStep.array().min(1).prefault([{}]),
  taskWeight: number.default(1),
  overallPassMark: number.default(100),
  startingFiles: file.array().default([]),
  allowedDomains: z.string().array().default([]),
  limits: limits.extend({ memoryGb: number.nullish() }).default({}),
});
export type Editor = z.infer<typeof editorSchema>;
export function blankCheck(type: CheckType): Editor['checks'][number] {
  const common = { name: '', type, weight: 1, required: false };
  switch (type) {
    case 'unit_tests':
      return { ...common, command: 'pytest', test_files: [] };
    case 'file_absent':
    case 'file_exists':
      return { ...common, path: '' };
    case 'file_json_equals':
      return { ...common, path: '', pointer: '', expected: null };
    case 'file_content_contains':
    case 'file_content_equals':
      return { ...common, path: '', expected: '' };
    case 'only_changed':
      return { ...common, paths: [] };
    case 'final_answer_matches':
      return { ...common, pattern: '' };
    default:
      return { ...common, expected: '' };
  }
}
export function lines(event: Event) {
  return event.target instanceof HTMLTextAreaElement
    ? event.target.value
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}
