import type { Tx } from '../database/database.js';

/** Stores the account's one-time link, in place of any it had. */
export async function savePasswordLink(
  tx: Tx,
  accountId: string,
  link: { tokenHash: string; expiresAt: Date },
) {
  await tx.passwordLink.upsert({
    where: { accountId },
    create: { accountId, ...link },
    update: link,
  });
}
