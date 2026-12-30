import { demoId } from '../platform/demo-id.js';
import {
  ConflictException,
  GoneException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Caller } from '../access/caller.js';
import { roleName } from '../platform/roles.js';
import { recordActivity } from '../platform/activity.js';
import { Database, type Tx } from '../database/database.js';
import { Emails } from '../email/emails.js';
import type { Invitation } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { SETTINGS, type Settings } from '../settings.js';
import type { Accept, InvitationAnswer, Invite, InviteResult } from './account.schema.js';
import { hashPassword } from './passwords.js';
import { lockPeople, projectName } from './people.js';
import { checkPassword, Policy } from './policy.js';
import { sha256 } from '../content-hash.js';
import { linkFor } from './secret-token.js';

function state(row: Invitation): InvitationAnswer['state'] {
  if (row.acceptedAt) return 'accepted';
  if (row.cancelledAt) return 'cancelled';
  return row.expiresAt <= new Date() ? 'expired' : 'sent';
}
function describe(row: Invitation, project: string | null): InvitationAnswer {
  return {
    id: row.id,
    email: row.email,
    projectId: row.projectId,
    project,
    role: row.role ?? 'admin',
    invitedBy: row.invitedBy,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    state: state(row),
  };
}

async function live(tx: Tx, token: string) {
  const link = await tx.invitationLink.findUnique({
    where: { tokenHash: sha256(token) },
    include: { invitation: true },
  });
  if (!link) throw new GoneException('Unknown invitation. Ask an admin.');
  const row = link.invitation;
  const status = state(row);
  if (link.ended || status !== 'sent')
    throw new GoneException(
      `Invitation ${status === 'sent' ? 'replaced' : status}. Ask ${row.invitedBy} for a new one.`,
    );
  return row;
}

async function editable(tx: Tx, id: string) {
  await lockPeople(tx);
  const row = isId(id) ? await tx.invitation.findUnique({ where: { id } }) : null;
  if (!row) throw new NotFoundException('No such invitation.');
  if (row.acceptedAt || row.cancelledAt) throw new ConflictException('This invitation has ended.');
  return row;
}

async function grant(
  tx: Tx,
  id: string,
  email: string,
  projectId: string | null,
  role: Invitation['role'],
) {
  if (projectId && role) {
    const data = { projectId, role, accountId: id };
    await tx.projectRole.upsert({
      where: { accountId_projectId_role: data },
      create: data,
      update: {},
    });
  } else if (!projectId && !role) {
    await tx.account.update({ where: { id }, data: { admin: true } });
  } else throw new ConflictException('Choose a project and role.');
  await Emails.queue(tx, {
    kind: 'access_change',
    to: email,
    text: projectId
      ? `You have been given the ${role ? await roleName(tx, role) : ''} role in ${await projectName(tx, projectId)}.`
      : 'You have been given the admin role.',
  });
}

@Injectable()
export class Invitations {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Policy) private readonly policy: Policy,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  async list() {
    const projects = await this.db.project.findMany({ select: { id: true, name: true } });
    const names = new Map(projects.map((p) => [p.id, p.name]));
    const rows = await this.db.invitation.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map((row) => describe(row, names.get(row.projectId ?? '') ?? null));
  }

  async read(token: string) {
    const row = await live(this.db, token);
    return {
      ...describe(row, row.projectId ? await projectName(this.db, row.projectId) : null),
      ...(row.role ? { roleName: await roleName(this.db, row.role) } : {}),
      passwordMinLength: (await this.policy.read()).passwordMinLength,
    };
  }

  private async send(tx: Tx, row: Invitation, link: string, tokenHash: string) {
    await tx.invitationLink.create({ data: { invitationId: row.id, tokenHash } });
    const role = row.projectId
      ? `${row.role ? await roleName(tx, row.role) : ''} in ${await projectName(tx, row.projectId)}`
      : 'admin';
    await Emails.queue(tx, {
      kind: 'invitation',
      to: row.email,
      expiresAt: row.expiresAt,
      text: `${row.invitedBy} invited you as ${role}.\n${link}`,
    });
  }

  async invite(caller: Caller, input: Invite): Promise<InviteResult> {
    const invitedBy = caller.name;
    const { email } = input;
    const projectId = 'admin' in input ? null : input.projectId;
    const role = 'admin' in input ? null : input.role;
    const { link, expiresAt, tokenHash } = linkFor(
      'invitation',
      (await this.policy.read()).invitationLinkDays * 24,
      this.settings.publicUrl,
    );
    return this.db.$transaction(async (tx) => {
      await lockPeople(tx);
      if (projectId === demoId) throw new ConflictException('The demo is read-only.');
      if (projectId) await projectName(tx, projectId);
      if (role) await roleName(tx, role);
      const account = await tx.account.findUnique({ where: { email } });
      if (account?.emailConfirmedAt) {
        await recordActivity(tx, {
          accountId: caller.id,
          action: 'role_given',
          targetKind: 'account',
          targetId: account.id,
          targetName: account.name,
          projectId,
          detail: role ? await roleName(tx, role) : 'admin',
        });
        await grant(tx, account.id, email, projectId, role);
        return { outcome: 'role_added' } as const;
      }
      const row = await tx.invitation.create({
        data: { email, projectId, role, invitedBy, expiresAt },
      });
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'invited',
        targetKind: 'invitation',
        targetId: row.id,
        targetName: email,
        projectId,
        detail: role ? await roleName(tx, role) : 'admin',
      });
      await this.send(tx, row, link, tokenHash);
      return { outcome: 'invited', id: row.id, link } as const;
    });
  }

  async again(id: string) {
    const { link, expiresAt, tokenHash } = linkFor(
      'invitation',
      (await this.policy.read()).invitationLinkDays * 24,
      this.settings.publicUrl,
    );
    return this.db.$transaction(async (tx) => {
      const previous = await editable(tx, id);
      if (previous.role) await roleName(tx, previous.role);
      await tx.invitationLink.updateMany({ where: { invitationId: id }, data: { ended: true } });
      const row = await tx.invitation.update({
        where: { id },
        data: { expiresAt, createdAt: new Date() },
      });
      await this.send(tx, row, link, tokenHash);
      return { id, link };
    });
  }

  async cancel(id: string) {
    await this.db.$transaction(async (tx) => {
      await editable(tx, id);
      await tx.invitation.update({ where: { id }, data: { cancelledAt: new Date() } });
    });
  }

  async accept({ token, name, password }: Accept) {
    await live(this.db, token);
    checkPassword(password, await this.policy.read());
    const passwordHash = await hashPassword(password);
    return this.db.$transaction(async (tx) => {
      await lockPeople(tx);
      const row = await live(tx, token);
      const { email, projectId, role } = row;
      const existing = await tx.account.findUnique({ where: { email } });
      // A sign-up made after the invitation must not let the link reset an existing password.
      if (existing?.emailConfirmedAt)
        throw new GoneException(
          `This address already has an account. Ask ${row.invitedBy} to add the role.`,
        );
      const data = {
        email,
        name,
        passwordHash,
        emailConfirmedAt: new Date(),
        confirmationHash: null,
        confirmationExpiresAt: null,
      };
      const person = existing
        ? await tx.account.update({ where: { id: existing.id, emailConfirmedAt: null }, data })
        : await tx.account.create({ data });
      await recordActivity(tx, {
        accountId: person.id,
        action: 'role_given',
        targetKind: 'account',
        targetId: person.id,
        targetName: name,
        projectId,
        detail: role ? await roleName(tx, role) : 'admin',
      });
      await grant(tx, person.id, email, projectId, role);
      await tx.invitation.update({ where: { id: row.id }, data: { acceptedAt: new Date() } });
      return { id: person.id, passwordVersion: person.passwordVersion };
    });
  }
}
