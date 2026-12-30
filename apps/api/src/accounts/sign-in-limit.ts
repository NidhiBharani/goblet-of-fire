import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../database/database.js';
import type { AccountSettings } from './account.schema.js';
import { sha256 } from '../content-hash.js';

const MINUTE_MS = 60_000;

/** A sign-in attempt that was let through and counted. */
export interface Attempted {
  /** Call it when the password was right, so the attempt no longer counts. */
  succeeded: () => Promise<void>;
}

/**
 * Pauses sign-in after too many wrong tries, counted per account and per network address. An
 * account that does not exist is counted like any other, so a pause says nothing about it.
 */
@Injectable()
export class SignInLimit {
  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * Counts an attempt before its password is checked, so attempts sent at once cannot slip past.
   * Answers nothing while sign-in is paused.
   */
  async attempt(
    email: string,
    networkAddress: string,
    settings: AccountSettings,
  ): Promise<Attempted | undefined> {
    const address = sha256(`address:${networkAddress}`);
    const account = sha256(`account:${email}`);
    if (!(await this.count(address, settings.signInTriesPerAddress, settings.signInPauseMinutes)))
      return undefined;
    if (!(await this.count(account, settings.signInTriesPerAccount, settings.signInPauseMinutes))) {
      await this.uncount(address);
      return undefined;
    }
    return {
      succeeded: async () => {
        // The address keeps its other wrong tries: they may have been at other accounts.
        await this.uncount(address);
        await this.database.signInTries.deleteMany({ where: { subjectHash: account } });
      },
    };
  }

  /** Adds one try, unless the subject is paused. Tries from before the pause's length are forgotten. */
  private async count(subjectHash: string, most: number, pause: number): Promise<boolean> {
    const now = new Date();
    const forgottenBefore = new Date(now.getTime() - pause * MINUTE_MS);
    const changed = await this.database.$executeRaw`
      INSERT INTO "SignInTries" AS stored ("subjectHash", "tries", "lastAt")
      VALUES (${subjectHash}, 1, ${now})
      ON CONFLICT ("subjectHash") DO UPDATE SET
        "tries" = CASE WHEN stored."lastAt" <= ${forgottenBefore} THEN 1 ELSE stored."tries" + 1 END,
        "lastAt" = ${now}
      WHERE stored."tries" < ${most} OR stored."lastAt" <= ${forgottenBefore}`;
    return changed === 1;
  }

  private async uncount(subjectHash: string): Promise<void> {
    await this.database.signInTries.updateMany({
      where: { subjectHash, tries: { gt: 0 } },
      data: { tries: { decrement: 1 } },
    });
  }
}
