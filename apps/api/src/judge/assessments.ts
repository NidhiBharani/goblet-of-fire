import { leftOutSchema } from '../trials/failures.schema.js';
import type { VersionContent } from '../tasks/task.schema.js';

export function rubrics(content: VersionContent) {
  return [...content.steps, content].filter((rule) => rule.criteria.length);
}

export function filesOmitted(leftOut: unknown) {
  return leftOutSchema.parse(leftOut).some((missing) => missing.what === 'changed_files');
}

/** A check refresh can reuse existing judge marks even if file retention was disabled. */
export function needsFiles(
  { criteria, checks }: Pick<VersionContent, 'criteria' | 'checks'>,
  rejudge: boolean,
) {
  return (rejudge && criteria.length > 0) || checks.some((c) => !c.type.startsWith('final_answer'));
}
