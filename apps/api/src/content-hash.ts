import { createHash } from 'node:crypto';

/** SHA-256 of a version's content. The order of an object's keys makes no difference. */
export function contentHash(content: object): string {
  const canonical = JSON.stringify(content, (_, value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  );
  return createHash('sha256').update(canonical).digest('hex');
}
