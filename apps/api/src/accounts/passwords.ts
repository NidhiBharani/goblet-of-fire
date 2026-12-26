import { argon2, randomBytes, timingSafeEqual, type Argon2Parameters } from 'node:crypto';
import { promisify } from 'node:util';
import { dictionary } from '@zxcvbn-ts/language-common';

// OWASP's minimum for Argon2id. Each hash carries its own parameters, so these can be raised later.
const cost = { memory: 19_456, passes: 2, parallelism: 1 };
const HASH_BYTES = 32;
const SALT_BYTES = 16;

const derive = promisify(
  (parameters: Argon2Parameters, done: (error: Error | null, key: Buffer) => void) => {
    argon2('argon2id', parameters, done);
  },
);

/** The same password typed on another keyboard can arrive as other code points. */
function asTyped(password: string): string {
  return password.normalize('NFKC');
}

function encode(bytes: Buffer): string {
  return bytes.toString('base64').replaceAll('=', '');
}

/** About 49,000 passwords, all lower case. */
const common = new Set(dictionary['passwords-common']);

/** Why a new password is refused, or nothing when it may be used. */
export function reasonToRefuse(password: string, minLength: number): string | undefined {
  // Counted in characters, not in the two units JavaScript uses for some of them.
  if (Array.from(asTyped(password)).length < minLength) {
    return `Use at least ${String(minLength)} characters.`;
  }
  if (common.has(asTyped(password).toLowerCase())) {
    return 'This password is on a list of common passwords. Choose another.';
  }
  return undefined;
}

/** Hashes a password with Argon2id, in the standard text form that names its parameters. */
export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(SALT_BYTES);
  const key = await derive({ message: asTyped(password), nonce, tagLength: HASH_BYTES, ...cost });
  const { memory, passes, parallelism } = cost;
  const parameters = `m=${String(memory)},t=${String(passes)},p=${String(parallelism)}`;
  return `$argon2id$v=19$${parameters}$${encode(nonce)}$${encode(key)}`;
}

const storedHash =
  /^\$argon2id\$v=19\$m=(?<memory>\d+),t=(?<passes>\d+),p=(?<parallelism>\d+)\$(?<salt>[^$]+)\$(?<key>[^$]+)$/;

/** Hashed once, so that a sign-in to no account takes as long as one to a real account. */
const nobody = hashPassword(randomBytes(SALT_BYTES).toString('hex'));

/** Without a stored hash the answer is no, and takes as long. */
export async function passwordMatches(password: string, stored: string | null): Promise<boolean> {
  const parts = storedHash.exec(stored ?? (await nobody))?.groups;
  if (!parts?.['salt'] || !parts['key']) throw new Error('A stored password hash is malformed');
  const expected = Buffer.from(parts['key'], 'base64');
  const actual = await derive({
    message: asTyped(password),
    nonce: Buffer.from(parts['salt'], 'base64'),
    tagLength: expected.length,
    memory: Number(parts['memory']),
    passes: Number(parts['passes']),
    parallelism: Number(parts['parallelism']),
  });
  return timingSafeEqual(actual, expected) && stored !== null;
}
