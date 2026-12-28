import { createHash, randomBytes } from 'node:crypto';

/** A value nobody can guess, for a cookie or a link. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** What is stored in place of a token. A token is random, so a plain hash is enough. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
