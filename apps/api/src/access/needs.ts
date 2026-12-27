import { SetMetadata, type CustomDecorator } from '@nestjs/common';
import type { Database } from '../database/database.js';
import type { Permission, PlatformPermission, ProjectPermission } from './permissions.js';

/** What a request is about. */
export interface Target {
  projectId: string;
  /** Who created it. Left out, a permission marked Own refuses. */
  ownerId?: string;
}

/** Finds what a request is about from the parameters in its address. */
export type FindTarget = (
  params: Record<string, string>,
  database: Database,
) => Target | undefined | Promise<Target | undefined>;

/**
 * For a route about no single project. It opens to anyone who holds the permission in at least one,
 * so the handler must answer only about the caller's own projects.
 */
export const IN_ANY_PROJECT = Symbol('IN_ANY_PROJECT');

export type Access =
  | 'no-sign-in'
  | 'only-sign-in'
  | { permissions: Permission[]; target?: FindTarget | typeof IN_ANY_PROJECT };

export const ACCESS = Symbol('ACCESS');

/**
 * Names the permission a route needs, or several, which it needs all of. Every route has one:
 * without it the route refuses everyone. A permission that is held per project also needs to know
 * which project the request is about.
 */
export function Needs(permission: PlatformPermission): CustomDecorator<symbol>;
export function Needs(
  permission: ProjectPermission | ProjectPermission[],
  target: FindTarget | typeof IN_ANY_PROJECT,
): CustomDecorator<symbol>;
export function Needs(
  permission: Permission | Permission[],
  target?: FindTarget | typeof IN_ANY_PROJECT,
): CustomDecorator<symbol> {
  const permissions = Array.isArray(permission) ? permission : [permission];
  return SetMetadata<symbol, Access>(ACCESS, target ? { permissions, target } : { permissions });
}

/** Opens a route to anyone. Only for signing in and the container health check. */
export function NeedsNoSignIn(): CustomDecorator<symbol> {
  return SetMetadata<symbol, Access>(ACCESS, 'no-sign-in');
}

/** Opens a route to any account, even one with no role. Only for signing out. */
export function NeedsOnlySignIn(): CustomDecorator<symbol> {
  return SetMetadata<symbol, Access>(ACCESS, 'only-sign-in');
}
