import { recordActivity } from '../platform/activity.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { seal } from '../secrets/secret-box.js';
import { SETTINGS, type Settings } from '../settings.js';
import { DeliveryWorker, isEmailKind } from './delivery.js';
import {
  mailServerSchema,
  testEmailSchema,
  type EmailAnswer,
  type MailServerAnswer,
  type MailServerInput,
} from './email.schema.js';

@Controller()
export class MailController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(DeliveryWorker) private readonly delivery: DeliveryWorker,
  ) {}
  @Get('mail-server')
  @Needs('email.configure')
  async server(): Promise<MailServerAnswer> {
    const { id, encryptedPassword, ...fields } = await this.delivery.server();
    return {
      ...mailServerSchema.parse(fields),
      passwordSet: encryptedPassword !== null,
      testInbox: id === 0,
    };
  }
  @Put('mail-server')
  @Needs('email.configure')
  async save(
    @CurrentCaller() caller: Caller,
    @Body({ schema: mailServerSchema }) { password, ...fields }: MailServerInput,
  ) {
    const current = await this.delivery.server();
    // Do not forward a stored password to a replacement server.
    const same =
      current.host === fields.host &&
      current.port === fields.port &&
      current.security === fields.security &&
      current.username === fields.username;
    const encryptedPassword = password
      ? seal(password, this.settings.secretsKey, 'mail')
      : same && password === undefined
        ? current.encryptedPassword
        : null;
    const data = { ...fields, encryptedPassword };
    await this.db.$transaction(async (tx) => {
      await tx.mailServer.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'setting_changed',
        targetKind: 'settings',
        targetId: null,
        targetName: 'Mail server',
      });
    });
    return this.server();
  }
  @Post('mail-server/test')
  @Needs('email.configure')
  @HttpCode(200)
  test(@Body({ schema: testEmailSchema }) { to }: { to: string }) {
    return this.delivery.send(
      to,
      'Goblet of Fire mail test',
      'The mail server accepted this test email.',
    );
  }
  @Get('emails')
  @Needs('email.configure')
  async list(): Promise<EmailAnswer[]> {
    const rows = await this.db.email.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        to: true,
        kind: true,
        state: true,
        tries: true,
        lastError: true,
        createdAt: true,
        sentAt: true,
        nextAt: true,
        expiresAt: true,
      },
    });
    return rows.map(({ kind, state, createdAt, sentAt, nextAt, expiresAt, ...rest }) => {
      if (!isEmailKind(kind) || (state !== 'waiting' && state !== 'sent' && state !== 'failed'))
        throw new Error('Unknown email kind or state');
      return {
        ...rest,
        kind,
        state,
        createdAt: createdAt.toISOString(),
        sentAt: sentAt?.toISOString() ?? null,
        nextAt: state === 'waiting' ? nextAt.toISOString() : null,
        expiresAt: expiresAt?.toISOString() ?? null,
        canSendAgain:
          state !== 'sent' && rest.lastError !== null && (!expiresAt || expiresAt > new Date()),
      };
    });
  }
  @Post('emails/:id/send-again')
  @Needs('email.configure')
  @HttpCode(202)
  async retry(@Param('id') id: string) {
    const now = new Date();
    if (
      !isId(id) ||
      !(
        await this.db.email.updateMany({
          where: {
            id,
            state: { not: 'sent' },
            lastError: { not: null },
            text: { not: null },
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          data: { tries: 0, state: 'waiting', lastError: null, nextAt: now },
        })
      ).count
    )
      throw new ConflictException('This email cannot be sent again.');
  }
}
