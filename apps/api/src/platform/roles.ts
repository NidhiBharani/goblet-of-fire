import { BadRequestException } from '@nestjs/common';
import { isId } from '../is-id.js';
import { customGrants } from './platform.schema.js';
import type { Permission, Grants } from '../access/permissions.js';
import type { Tx } from '../database/database.js';

export const activeAdmin = { admin: true, deactivatedAt: null, emailConfirmedAt: { not: null } };

export function builtInRoleName(id: string) {
  return id.charAt(0).toUpperCase() + id.slice(1).replaceAll('_', ' ');
}

export async function roleName(tx: Tx, id: string) {
  if (!isId(id)) return builtInRoleName(id);
  const role = await tx.customRole.findUnique({ where: { id } });
  if (!role) throw new BadRequestException('Choose an existing role.');
  return role.name;
}

export async function customRoles(tx: Tx, roles: { role: string }[]) {
  const ids = roles.map((r) => r.role).filter(isId);
  const rows = ids.length ? await tx.customRole.findMany({ where: { id: { in: ids } } }) : [];
  return new Map(rows.map((r) => [r.id, customGrants.parse(r.grants)]));
}
export async function granting(tx: Tx, permission: Permission) {
  const rows = await tx.customRole.findMany();
  return rows
    .filter((r) => {
      const grants: Grants = customGrants.parse(r.grants);
      return grants[permission];
    })
    .map((r) => r.id);
}
