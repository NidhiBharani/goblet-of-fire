import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs, IN_ANY_PROJECT } from '../access/needs.js';
import { grantsOf } from '../access/permissions.js';
import { lockPeople, type Tx } from '../accounts/people.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { isId } from '../is-id.js';
import { recordActivity } from './activity.js';
import { customGrants, roleInput, type RoleInput, type RoleAnswer } from './platform.schema.js';

import { builtInRoleName } from './roles.js';

const builtIns = ['admin', 'engineer', 'author', 'reviewer', 'decision_maker'] as const;
function key(name: string) {
  return name.toLowerCase().replaceAll('_', ' ');
}
async function usage(tx: Tx, role: string) {
  const accounts = await tx.account.findMany({
    where: role === 'admin' ? { admin: true } : { roles: { some: { role } } },
    select: { id: true, name: true, roles: { where: { role }, select: { projectId: true } } },
  });
  const invitations = await tx.invitation.findMany({
    where: {
      role: role === 'admin' ? null : role,
      acceptedAt: null,
      cancelledAt: null,
      expiresAt: { gt: new Date() },
    },
  });
  return [
    ...accounts.flatMap(({ id, name, roles }) =>
      (role === 'admin' ? [null] : roles.map((r) => r.projectId)).map((projectId) => ({
        id,
        name,
        projectId,
      })),
    ),
    ...invitations.map(({ id, email, projectId }) => ({ id, name: email, projectId })),
  ];
}
async function editable(tx: Tx, id: string) {
  if (!isId(id)) throw new ConflictException('Built-in roles cannot change.');
  const row = await tx.customRole.findUnique({ where: { id } });
  if (!row) throw new NotFoundException();
  return row;
}
@Controller('roles')
export class RolesController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  @Needs('user.view', IN_ANY_PROJECT)
  async list(@CurrentCaller() caller: Caller): Promise<RoleAnswer[]> {
    const rows = await this.db.customRole.findMany({ orderBy: { name: 'asc' } });
    const roles: RoleAnswer[] = [
      ...builtIns.map((id) => ({
        id,
        name: builtInRoleName(id),
        builtIn: true,
        grants: { ...grantsOf([id], 'everywhere'), ...grantsOf([id], 'their-projects') },
      })),
      ...rows.map((r) => ({ ...r, builtIn: false, grants: customGrants.parse(r.grants) })),
    ];
    if (caller.admin) for (const role of roles) role.inUseBy = await usage(this.db, role.id);
    return roles;
  }
  @Post()
  @Needs('role.edit')
  create(@CurrentCaller() caller: Caller, @Body({ schema: roleInput }) input: RoleInput) {
    return this.save(caller, input);
  }
  @Put(':roleId')
  @Needs('role.edit')
  edit(
    @CurrentCaller() caller: Caller,
    @Body({ schema: roleInput }) input: RoleInput,
    @Param('roleId') id: string,
  ) {
    return this.save(caller, input, id);
  }
  private save(caller: Caller, input: RoleInput, id?: string): Promise<RoleAnswer> {
    return this.db.$transaction(async (tx) => {
      await lockPeople(tx);
      if (id) await editable(tx, id);
      const name = key(input.name);
      if (
        builtIns.some((r) => key(r) === name) ||
        (await tx.customRole.findMany()).some((r) => r.id !== id && key(r.name) === name)
      )
        throw new ConflictException('That role name is taken.');
      const data = { name: input.name, grants: toJson(input.grants) };
      const row = id
        ? await tx.customRole.update({ where: { id }, data })
        : await tx.customRole.create({ data });
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'role_saved',
        targetKind: 'role',
        targetId: row.id,
        targetName: row.name,
      });
      return { ...row, builtIn: false, grants: input.grants, inUseBy: await usage(tx, row.id) };
    });
  }
  @Delete(':roleId')
  @HttpCode(204)
  @Needs('role.edit')
  remove(@CurrentCaller() caller: Caller, @Param('roleId') id: string) {
    return this.db.$transaction(async (tx) => {
      await lockPeople(tx);
      const role = await editable(tx, id);
      const inUseBy = await usage(tx, id);
      if (inUseBy.length) throw new ConflictException({ message: 'This role is in use.', inUseBy });
      await tx.customRole.delete({ where: { id } });
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'role_deleted',
        targetKind: 'role',
        targetId: id,
        targetName: role.name,
      });
    });
  }
}
