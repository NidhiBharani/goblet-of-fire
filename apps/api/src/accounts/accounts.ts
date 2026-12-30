import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../database/database.js';
import type { Account } from '../generated/prisma/client.js';
import { hashPassword, passwordMatches } from './passwords.js';
import { sha256 } from '../content-hash.js';

@Injectable()
export class Accounts {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** The account with this email and password, found in the same time whether or not it exists. */
  async withPassword(email: string, password: string): Promise<Account | undefined> {
    const account = await this.database.account.findUnique({ where: { email } });
    const matches = await passwordMatches(password, account?.passwordHash ?? null);
    return account?.emailConfirmedAt && !account.deactivatedAt && matches ? account : undefined;
  }

  /** Whose password a one-time link sets, if the link still works. */
  async ownerOfLink(token: string): Promise<{ email: string } | undefined> {
    const link = await this.database.passwordLink.findUnique({
      where: {
        tokenHash: sha256(token),
        expiresAt: { gt: new Date() },
        account: { deactivatedAt: null, emailConfirmedAt: { not: null } },
      },
      select: { account: { select: { email: true } } },
    });
    return link?.account;
  }

  /**
   * Sets the password of the link's owner, if the link still works. This uses the link up and ends
   * every session the account has.
   */
  async setPassword(token: string, password: string): Promise<Account | undefined> {
    const passwordHash = await hashPassword(password);
    return this.database.$transaction(async (transaction) => {
      const link = await transaction.passwordLink.findUnique({
        where: { tokenHash: sha256(token) },
      });
      // Of two uses at the same moment, only one removes the link.
      const { count } = await transaction.passwordLink.deleteMany({
        where: {
          tokenHash: sha256(token),
          expiresAt: { gt: new Date() },
          account: { deactivatedAt: null, emailConfirmedAt: { not: null } },
        },
      });
      if (!link || count === 0) return undefined;
      return transaction.account.update({
        where: { id: link.accountId },
        data: {
          pendingEmail: null,
          confirmationHash: null,
          confirmationExpiresAt: null,
          passwordHash,
          passwordVersion: { increment: 1 },
        },
      });
    });
  }
}
