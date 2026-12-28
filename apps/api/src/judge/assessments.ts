import type { VersionContent } from '../tasks/task.schema.js';

export function rubrics(content: VersionContent) {
  return [...content.steps, content].filter((rule) => rule.criteria.length);
}

/** A check refresh can reuse existing judge marks even if file retention was disabled. */
export function needsFiles(content: VersionContent, rejudge: boolean) {
  return [...content.steps, content].some(
    ({ criteria, checks }) =>
      (rejudge && criteria.length > 0) || checks.some((c) => !c.type.startsWith('final_answer')),
  );
}
