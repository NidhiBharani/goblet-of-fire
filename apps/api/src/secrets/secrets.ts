import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

function key(value: string | undefined) {
  if (!value || !/^[0-9a-f]{64}$/i.test(value))
    throw new BadRequestException(
      'Set SECRETS_KEY to 32 random bytes in hexadecimal before saving a password.',
    );
  return Buffer.from(value, 'hex');
}

export function encrypt(secret: string, value: string | undefined) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(value), nonce);
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64');
}

export function decrypt(saved: string, value: string | undefined) {
  const bytes = Buffer.from(saved, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(value), bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
}
