import { expect } from 'vitest';

export function containsRow(fields: object): unknown {
  return expect.arrayContaining([expect.objectContaining(fields)]);
}
