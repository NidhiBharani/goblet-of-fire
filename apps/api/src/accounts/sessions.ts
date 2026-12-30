import { customRoles } from '../platform/roles.js';
import { recordActivity } from '../platform/activity.js';
import { Inject, Injectable } from '@nestjs/common';
import { parseCookie } from 'cookie';
import type { CookieOptions, Request, Response } from 'express';
import type { Caller } from '../access/caller.js';
import { Database } from '../database/database.js';
import { SETTINGS, type Settings } from '../settings.js';
import { Policy } from './policy.js';
import { sha256 } from '../content-hash.js';
import { newToken } from './secret-token.js';

const COOKIE = 'goblet_session';
const DAY_MS = 86_400_000;

/** Who is signed in, held in PostgreSQL and named by a cookie no script can read. */
@Injectable()
export class Sessions {
  private readonly cookie: CookieOptions;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    @Inject(Policy) private readonly policy: Policy,
    @Inject(Database) private readonly database: Database,
  ) {
    this.cookie = {
      httpOnly: true,
      sameSite: 'strict',
      secure: settings.publicUrl.startsWith('https:'),
      path: '/',
    };
  }

  /** Signs the browser in. The session holds only while the account keeps this password version. */
  async start(account: { id: string; passwordVersion: number }, response: Response): Promise<void> {
    const token = newToken();
    await this.removeEndedSessions(account);
    const maxAge = (await this.policy.read()).sessionDays * DAY_MS;
    await this.database.$transaction(async (tx) => {
      await tx.session.create({
        data: {
          tokenHash: sha256(token),
          accountId: account.id,
          passwordVersion: account.passwordVersion,
          expiresAt: new Date(Date.now() + maxAge),
        },
      });
      await recordActivity(tx, {
        accountId: account.id,
        action: 'signed_in',
        targetId: account.id,
        targetKind: 'account',
        targetName: (
          await tx.account.findUniqueOrThrow({ where: { id: account.id }, select: { name: true } })
        ).name,
      });
    });
    response.cookie(COOKIE, token, { ...this.cookie, maxAge });
  }

  async find(request: Request): Promise<Caller | undefined> {
    const token = tokenIn(request);
    if (!token) return undefined;
    const session = await this.database.session.findUnique({
      where: { tokenHash: sha256(token) },
      include: { account: { include: { roles: true } } },
    });
    if (!session || session.expiresAt <= new Date()) return undefined;
    if (session.account.deactivatedAt || !session.account.emailConfirmedAt) return undefined;
    if (session.passwordVersion !== session.account.passwordVersion) return undefined;
    const { id, name, email, admin, roles } = session.account;
    return { id, name, email, admin, roles, custom: await customRoles(this.database, roles) };
  }

  /** Signs the browser out. */
  async end(request: Request, response: Response): Promise<void> {
    await this.database.session.deleteMany({
      where: { tokenHash: sha256(tokenIn(request) ?? '') },
    });
    response.clearCookie(COOKIE, this.cookie);
  }

  /** They no longer work. This only keeps the table small. */
  private async removeEndedSessions(account: {
    id: string;
    passwordVersion: number;
  }): Promise<void> {
    await this.database.session.deleteMany({
      where: {
        accountId: account.id,
        OR: [
          { expiresAt: { lte: new Date() } },
          { passwordVersion: { lt: account.passwordVersion } },
        ],
      },
    });
  }
}

function tokenIn(request: Request): string | undefined {
  return parseCookie(request.headers.cookie ?? '')[COOKIE];
}
