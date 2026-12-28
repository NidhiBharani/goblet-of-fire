import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Database } from '../database/database.js';
import { Emails } from '../email/emails.js';
import type { Prisma } from '../generated/prisma/client.js';
import { SETTINGS, type Settings } from '../settings.js';
import type { Confirmation, SignUp } from './account.schema.js';
import { hashPassword, passwordMatches } from './passwords.js';
import { Policy, checkPassword } from './policy.js';
import { newToken, sha256 } from './secret-token.js';

export function linkFor(path: string, hours: number, base: string) {
  const token = newToken();
  return {
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + hours * 3600000),
    link: new URL('/' + path + '/' + token, base).href,
  };
}

export async function removeExpired(tx: Prisma.TransactionClient) {
  await tx.account.deleteMany({
    where: { emailConfirmedAt: null, confirmationExpiresAt: { lte: new Date() } },
  });
}

@Injectable()
export class Registration {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Policy) private readonly policy: Policy,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  async signUp({ email, password, name }: SignUp) {
    const policy = await this.policy.read();
    if (policy.mode === 'invitation_only')
      throw new ForbiddenException({
        code: 'sign_up_closed',
        message: 'Ask an admin for an invitation.',
      });
    if (
      policy.mode === 'email_domains' &&
      !policy.domains.includes(email.slice(email.lastIndexOf('@') + 1))
    )
      throw new ForbiddenException({
        code: 'domain_not_allowed',
        message: 'This email domain cannot sign up.',
      });
    checkPassword(password, policy);
    const passwordHash = await hashPassword(password);
    await this.db.$transaction(async (tx) => {
      await removeExpired(tx);
      const { count: created } = await tx.account.createMany({
        data: [{ email, name, passwordHash, emailConfirmedAt: null }],
        skipDuplicates: true,
      });
      // Nobody has proved they own an unconfirmed address, so the latest sign-up replaces the earlier
      // one. Otherwise its password would still open the account after the owner confirms.
      const { count: replaced } = await tx.account.updateMany({
        where: { email, emailConfirmedAt: null, deactivatedAt: null },
        data: { name, passwordHash },
      });
      if (!created && !replaced) {
        await Emails.queue(tx, {
          kind: 'email_confirmation',
          to: email,
          intro: 'This address already has an account.',
          text: 'Someone tried to sign up with your email. Your password is unchanged. Sign in or ask for a new confirmation or password reset.',
        });
        return;
      }
      const { id } = await tx.account.findUniqueOrThrow({ where: { email } });
      await this.confirmation(tx, id, email, policy.confirmLinkHours);
    });
  }

  private async confirmation(tx: Prisma.TransactionClient, id: string, to: string, hours: number) {
    const { tokenHash, expiresAt, link } = linkFor('confirm-email', hours, this.settings.publicUrl);
    await tx.account.update({
      where: { id },
      data: { confirmationHash: tokenHash, confirmationExpiresAt: expiresAt },
    });
    await Emails.queue(tx, { kind: 'email_confirmation', to, text: link, expiresAt });
  }

  async resend(email: string) {
    const policy = await this.policy.read();
    await this.db.$transaction(async (tx) => {
      await removeExpired(tx);
      const person = await tx.account.findUnique({ where: { email, deactivatedAt: null } });
      if (person && (!person.emailConfirmedAt || person.pendingEmail))
        await this.confirmation(
          tx,
          person.id,
          person.pendingEmail ?? email,
          policy.confirmLinkHours,
        );
    });
  }

  async changeEmail(id: string, email: string) {
    const policy = await this.policy.read();
    await this.db.$transaction(async (tx) => {
      if (await tx.account.findUnique({ where: { email } }))
        throw new ConflictException('Choose another email address.');
      await tx.account.update({ where: { id }, data: { pendingEmail: email } });
      await this.confirmation(tx, id, email, policy.confirmLinkHours);
    });
  }

  async confirm({ token, password }: Confirmation) {
    const confirmationHash = sha256(token);
    await removeExpired(this.db);
    return this.db.$transaction(async (tx) => {
      const person = await tx.account.findUnique({ where: { confirmationHash } });
      const gone = new GoneException(
        'This link is no longer valid. Ask for a new confirmation or sign up again.',
      );
      if (!person || person.deactivatedAt || !person.confirmationExpiresAt) throw gone;
      if (person.confirmationExpiresAt <= new Date()) throw gone;
      if (!person.emailConfirmedAt) {
        if (password === undefined)
          throw new HttpException('Enter the password chosen at sign-up.', 428);
        if (!(await passwordMatches(password, person.passwordHash)))
          throw new BadRequestException('The password does not match the one used at sign-up.');
      }
      const email = person.pendingEmail ?? person.email;
      if (person.pendingEmail && (await tx.account.findUnique({ where: { email } })))
        throw new ConflictException('Choose another email address.');
      const [confirmed] = await tx.account.updateManyAndReturn({
        where: {
          confirmationHash,
          passwordHash: person.passwordHash,
          confirmationExpiresAt: { gt: new Date() },
          deactivatedAt: null,
        },
        data: {
          email,
          emailConfirmedAt: new Date(),
          confirmationHash: null,
          confirmationExpiresAt: null,
          pendingEmail: null,
        },
        select: { id: true, passwordVersion: true },
      });
      if (!confirmed) throw gone;
      if (person.pendingEmail) {
        await tx.passwordLink.deleteMany({ where: { accountId: person.id } });
        return;
      }
      await Emails.admins(tx, {
        kind: 'access_request',
        text: `${person.name} (${email}) confirmed their address and is waiting for a role.`,
      });
      return confirmed;
    });
  }

  async reset(email: string) {
    const policy = await this.policy.read();
    await this.db.$transaction(async (tx) => {
      const person = await tx.account.findUnique({
        where: { email, emailConfirmedAt: { not: null }, deactivatedAt: null },
      });
      if (!person) return;
      const { link, ...data } = linkFor(
        'reset-password',
        policy.resetLinkHours,
        this.settings.publicUrl,
      );
      await tx.passwordLink.upsert({
        where: { accountId: person.id },
        create: { accountId: person.id, ...data },
        update: data,
      });
      await Emails.queue(tx, {
        kind: 'password_reset',
        to: email,
        text: link,
        expiresAt: data.expiresAt,
      });
    });
  }
}
