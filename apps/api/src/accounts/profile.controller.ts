import { recordActivity } from '../platform/activity.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Patch,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs, NeedsNoSignIn, NeedsOnlySignIn } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { Emails } from '../email/emails.js';
import {
  accessRequestSchema,
  accountSettingsSchema,
  addressSchema,
  changePasswordSchema,
  nameSchema,
  confirmationSchema,
  policyFields,
  signUpSchema,
  type AccessContact,
  type AccessRequest,
  type AccountAnswer,
  type AccountSettings,
  type ChangePassword,
  type Confirmation,
  type SignUp,
  type SignUpSettings,
} from './account.schema.js';
import { Accounts } from './accounts.js';
import { hashPassword } from './passwords.js';
import { Policy, checkPassword, stateOf } from './policy.js';
import { Registration } from './registration.js';
import { Sessions } from './sessions.js';

@Controller()
export class ProfileController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Policy) private readonly policy: Policy,
    @Inject(Registration) private readonly registration: Registration,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Accounts) private readonly accounts: Accounts,
  ) {}

  @Get('account-settings')
  @Needs('signup.configure')
  settings() {
    return this.policy.read();
  }

  @Put('account-settings')
  @Needs('signup.configure')
  async configure(
    @CurrentCaller() caller: Caller,
    @Body({ schema: policyFields.partial() }) input: Partial<AccountSettings>,
  ) {
    const parsed = accountSettingsSchema.safeParse({ ...(await this.policy.read()), ...input });
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message);
    const policy = toJson(parsed.data);
    await this.db.$transaction(async (tx) => {
      await tx.accountSettings.upsert({
        where: { id: 1 },
        create: { id: 1, policy },
        update: { policy },
      });
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'setting_changed',
        targetKind: 'settings',
        targetId: null,
        targetName: 'Account settings',
      });
    });
    return parsed.data;
  }

  @Get('sign-up')
  @NeedsNoSignIn()
  async options(): Promise<SignUpSettings> {
    const { mode, passwordMinLength } = await this.policy.read();
    return { mode, passwordMinLength };
  }
  @Post('sign-up')
  @NeedsNoSignIn()
  @HttpCode(202)
  signUp(@Body({ schema: signUpSchema }) input: SignUp) {
    return this.registration.signUp(input);
  }

  @Post('email-confirmation/send')
  @NeedsNoSignIn()
  @HttpCode(202)
  resend(@Body({ schema: addressSchema }) { email }: { email: string }) {
    return this.registration.resend(email);
  }

  @Post('email-confirmation/use')
  @NeedsNoSignIn()
  @HttpCode(204)
  async confirm(
    @Body({ schema: confirmationSchema }) input: Confirmation,
    @Res({ passthrough: true }) response: Response,
  ) {
    const account = await this.registration.confirm(input);
    if (account) await this.sessions.start(account, response);
  }

  @Post('password-reset')
  @NeedsNoSignIn()
  @HttpCode(202)
  reset(@Body({ schema: addressSchema }) { email }: { email: string }) {
    return this.registration.reset(email);
  }

  @Get('account')
  @NeedsOnlySignIn()
  async profile(@CurrentCaller() caller: Caller): Promise<AccountAnswer> {
    const person = await this.db.account.findUniqueOrThrow({
      where: { id: caller.id },
      include: { roles: true },
    });
    const { id, name, email, pendingEmail, emailConfirmedAt } = person;
    return {
      id,
      name,
      email,
      pendingEmail,
      state: stateOf(person),
      confirmedAt: emailConfirmedAt?.toISOString() ?? null,
    };
  }

  @Patch('account')
  @NeedsOnlySignIn()
  async rename(
    @CurrentCaller() caller: Caller,
    @Body({ schema: nameSchema }) { name }: { name: string },
  ) {
    await this.db.account.update({ where: { id: caller.id }, data: { name } });
    return this.profile(caller);
  }

  @Post('account/email')
  @NeedsOnlySignIn()
  @HttpCode(202)
  changeEmail(
    @CurrentCaller() caller: Caller,
    @Body({ schema: addressSchema }) { email }: { email: string },
  ) {
    return this.registration.changeEmail(caller.id, email);
  }

  @Post('account/password')
  @NeedsOnlySignIn()
  @HttpCode(204)
  async password(
    @CurrentCaller() caller: Caller,
    @Body({ schema: changePasswordSchema }) { currentPassword, newPassword }: ChangePassword,
    @Res({ passthrough: true }) response: Response,
  ) {
    const person = await this.accounts.withPassword(caller.email, currentPassword);
    if (!person || person.id !== caller.id)
      throw new BadRequestException('Incorrect current password.');
    checkPassword(newPassword, await this.policy.read());
    const passwordHash = await hashPassword(newPassword);
    const changed = await this.db.$transaction(async (tx) => {
      const [updated] = await tx.account.updateManyAndReturn({
        where: { id: caller.id, passwordVersion: person.passwordVersion, deactivatedAt: null },
        data: { passwordHash, passwordVersion: { increment: 1 } },
        select: { id: true, passwordVersion: true },
      });
      if (!updated) throw new ConflictException('Sign in again.');
      await tx.passwordLink.deleteMany({ where: { accountId: person.id } });
      return updated;
    });
    await this.sessions.start(changed, response);
  }

  @Get('access-contacts')
  @NeedsOnlySignIn()
  async contacts(@CurrentCaller() caller: Caller): Promise<AccessContact[]> {
    const people = await this.db.account.findMany({
      where: { admin: true, deactivatedAt: null, emailConfirmedAt: { not: null } },
      select: { name: true, email: true },
    });
    return caller.admin || caller.roles.length ? people : people.map(({ name }) => ({ name }));
  }

  @Post('access-requests')
  @NeedsOnlySignIn()
  @HttpCode(202)
  async request(
    @CurrentCaller() caller: Caller,
    @Body({ schema: accessRequestSchema }) { permission, projectId }: AccessRequest,
  ) {
    const key = [caller.id, permission, projectId?.toLowerCase()].join('/');
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      const added =
        await tx.$executeRaw`INSERT INTO "AccessRequest" ("key","askedAt") VALUES (${key},${now})
 ON CONFLICT ("key") DO UPDATE SET "askedAt"=EXCLUDED."askedAt" WHERE "AccessRequest"."askedAt" <= ${new Date(now.getTime() - 86400000)}`;
      if (!added) return;
      const project = projectId ? await tx.project.findUnique({ where: { id: projectId } }) : null;
      await Emails.admins(tx, {
        kind: 'access_request',
        text: `${caller.name} (${caller.email}) asks for ${permission}${projectId ? ' in ' + (project?.name ?? projectId) : ''}.`,
      });
    });
  }
}
