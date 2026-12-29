import type { CheckType } from '@goblet/api/task';
import type { Editor } from '@goblet/api/task-editor';
export { editorStep, editorSchema, type Editor, type Assessment } from '@goblet/api/task-editor';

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
