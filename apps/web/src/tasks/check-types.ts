import type { CheckType } from '@goblet/api/task';

export const checkTypeNames: Record<CheckType, string> = {
  file_exists: 'File exists',
  file_absent: 'File absent',
  file_json_equals: 'JSON equals',
  only_changed: 'Only changed',
  unit_tests: 'Unit tests',
  file_content_equals: 'File equals',
  file_content_contains: 'File contains',
  final_answer_equals: 'Final answer equals',
  final_answer_contains: 'Final answer contains',
  final_answer_matches: 'Final answer matches',
};
