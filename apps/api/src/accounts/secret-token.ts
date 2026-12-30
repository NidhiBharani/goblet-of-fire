import { randomBytes } from 'node:crypto';
import { sha256 } from '../content-hash.js';

/**
 * A value nobody can guess, for a cookie or a link. Only its `sha256` is stored: a token is random,
 * so a plain hash is enough.
 */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** A one-time link, and what is stored of it. */
export function linkFor(path: string, hours: number, base: string) {
  const token = newToken();
  return {
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + hours * 3600000),
    link: new URL('/' + path + '/' + token, base).href,
  };
}
