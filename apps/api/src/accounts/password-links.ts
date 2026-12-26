import type { Prisma } from '../generated/prisma/client.js';
import type { Settings } from '../settings.js';
import { newToken, sha256 } from './secret-token.js';

const HOUR_MS = 3_600_000;

/** Makes the account's one-time link, in place of any it had, and returns its address. */
export async function writePasswordLink(
  database: Prisma.TransactionClient,
  settings: Settings,
  accountId: string,
): Promise<string> {
  const token = newToken();
  const link = {
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + settings.firstAdminLinkHours * HOUR_MS),
  };
  await database.passwordLink.upsert({
    where: { accountId },
    create: { accountId, ...link },
    update: link,
  });
  return new URL(`/start/${token}`, settings.publicUrl).href;
}
