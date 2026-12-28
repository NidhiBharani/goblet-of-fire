import { createHash } from 'node:crypto';
import { fail } from './config.js';

export function invalidKey(): never {
  return fail(401, 'invalid_key', 'Supply an active key for this API deployment.');
}
export function digest(key: string) {
  return createHash('sha256').update(key).digest('hex');
}
