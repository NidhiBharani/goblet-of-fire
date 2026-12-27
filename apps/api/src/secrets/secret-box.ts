import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

const algorithm = 'aes-256-gcm';

function derive(secret: string | undefined, salt: Buffer) {
  if (!secret) throw new BadRequestException('Set SECRETS_KEY before saving a secret.');
  return scryptSync(secret, salt, 32);
}

/** Each value has its own salt and nonce. The purpose binds it to the setting it was saved for. */
export function seal(value: string, secret: string | undefined, purpose: string) {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const cipher = createCipheriv(algorithm, derive(secret, salt), nonce);
  cipher.setAAD(Buffer.from(purpose));
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([salt, nonce, cipher.getAuthTag(), body]).toString('base64');
}

export function unseal(value: string, secret: string | undefined, purpose: string) {
  const data = Buffer.from(value, 'base64');
  const key = derive(secret, data.subarray(0, 16));
  try {
    const decipher = createDecipheriv(algorithm, key, data.subarray(16, 28));
    decipher.setAAD(Buffer.from(purpose));
    decipher.setAuthTag(data.subarray(28, 44));
    return Buffer.concat([decipher.update(data.subarray(44)), decipher.final()]).toString('utf8');
  } catch {
    throw new BadRequestException('Could not read the saved key. Check SECRETS_KEY.');
  }
}
