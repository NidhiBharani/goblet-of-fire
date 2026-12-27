import { optedOut } from './emails.js';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { Database } from '../database/database.js';
import { SETTINGS, type Settings } from '../settings.js';
import { unseal } from '../secrets/secret-box.js';
import { emailKinds, mailServerSchema, type Delivery, type EmailKind } from './email.schema.js';

function failure(error: string): Delivery {
  return { success: false, error };
}

@Injectable()
export class DeliveryWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private active = false;
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => void this.work(), 1000);
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async server() {
    return (
      (await this.db.mailServer.findUnique({ where: { id: 1 } })) ?? {
        id: 0,
        host: this.settings.inboxHost,
        port: this.settings.inboxSmtpPort,
        security: 'none',
        username: '',
        encryptedPassword: null,
        from: 'goblet@localhost.example',
      }
    );
  }

  async send(to: string, subject: string, text: string, verify = false): Promise<Delivery> {
    const saved = await this.server();
    const { host, port, security, username, from } = mailServerSchema.parse(saved);
    let password = '';
    try {
      if (saved.encryptedPassword)
        password = unseal(saved.encryptedPassword, this.settings.secretsKey, 'mail');
    } catch {
      return failure('Check SECRETS_KEY or save the mail password again.');
    }
    try {
      const transport = nodemailer.createTransport({
        host,
        port,
        secure: security === 'tls',
        requireTLS: security === 'starttls',
        ignoreTLS: security === 'none',
        ...(username ? { auth: { user: username, pass: password } } : {}),
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10000,
        dnsTimeout: 5000,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      if (verify) await transport.verify();
      else await transport.sendMail({ from, to, subject, text });
      return { success: true };
    } catch (error) {
      let reason = error instanceof Error ? error.message.trim() : '';
      if (!reason && error instanceof AggregateError)
        reason = error.errors
          .filter((e: unknown): e is Error => e instanceof Error)
          .map((e: Error) => e.message)
          .join(' ')
          .trim();
      if (!reason) reason = 'Could not reach the mail server.';
      if (password) {
        for (const secret of [
          password,
          Buffer.from(password).toString('base64'),
          Buffer.from('\0' + username + '\0' + password).toString('base64'),
        ])
          reason = reason.replaceAll(secret, '[removed]');
      }
      return failure(
        reason
          .replace(/\S*\/(?:invitation|reset-password|confirm-email)\/\S+/g, '[link]')
          .replaceAll('\0', '')
          .slice(0, 500),
      );
    }
  }

  private async work() {
    if (this.active) return;
    this.active = true;
    try {
      const now = new Date();
      await this.db.account.deleteMany({
        where: { emailConfirmedAt: null, confirmationExpiresAt: { lte: now } },
      });
      await this.db.email.updateMany({
        where: { text: { not: null }, expiresAt: { lte: now } },
        data: { text: null, state: 'failed', lastError: 'Link expired.' },
      });
      const due = await this.db.email.findMany({
        where: { state: 'waiting', nextAt: { lte: now } },
        orderBy: { nextAt: 'asc' },
        take: 10,
      });
      for (const row of due) {
        if (!row.text) continue;
        // A lease avoids duplicate sends across API replicas and releases after a crash.
        const nextAt = new Date(Date.now() + 120000);
        const { count } = await this.db.email.updateMany({
          where: { id: row.id, state: 'waiting', nextAt: row.nextAt },
          data: { nextAt },
        });
        if (!count) continue;
        if (isEmailKind(row.kind) && (await optedOut(this.db, row.to, row.kind))) {
          await this.db.email.deleteMany({ where: { id: row.id, state: 'waiting' } });
          continue;
        }
        const tries = row.tries + 1;
        const result =
          row.expiresAt && row.expiresAt <= new Date()
            ? failure('Link expired.')
            : await this.send(row.to, subjectOf(row.kind), row.text);
        await this.db.email.updateMany({
          where: { id: row.id, nextAt, state: 'waiting' },
          data: result.success
            ? { tries, state: 'sent', sentAt: new Date(), text: null, lastError: null }
            : {
                tries,
                state: tries >= 6 ? 'failed' : 'waiting',
                lastError: result.error,
                nextAt: new Date(Date.now() + 1000 * 2 ** tries),
              },
        });
      }
    } catch {
      // A database outage leaves the queue intact. Never log a row or a transport error here.
    } finally {
      this.active = false;
    }
  }
}

export function isEmailKind(kind: string): kind is EmailKind {
  return Object.hasOwn(emailKinds, kind);
}
function subjectOf(kind: string) {
  return isEmailKind(kind) ? emailKinds[kind].subject : 'Goblet of Fire';
}
