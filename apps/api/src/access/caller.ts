import { demoId } from '../platform/demo-id.js';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

import { permissionNames, grantsOf, type Grants } from './permissions.js';

/** The signed-in person making a request. */
export interface Caller {
  id: string;
  name: string;
  email: string;
  /** An admin covers the whole platform, every project included. */
  admin: boolean;
  /** Every other role is given in one project. */
  roles: { projectId: string; role: string }[];
  custom?: ReadonlyMap<string, Grants>;
}

/** What the caller holds wherever they are. */
export function platformGrants(caller: Caller): Grants {
  if (caller.admin) {
    return { ...grantsOf(['admin'], 'everywhere'), ...grantsOf(['admin'], 'their-projects') };
  }
  return grantsOf(
    caller.roles.map(({ role }) => role),
    'everywhere',
    caller.custom,
  );
}

/** What the caller's roles in one project add to that. */
export function projectGrants(caller: Caller, projectId: string): Grants {
  if (projectId.toLowerCase() === demoId) {
    const grants = grantsOf(
      caller.roles.map((r) => r.role),
      'their-projects',
      caller.custom,
    );
    const viewing: Grants = {};
    for (const permission of permissionNames) {
      const grant = grants[permission];
      if (grant && permission.endsWith('.view')) viewing[permission] = grant;
    }
    return viewing;
  }
  const there = caller.roles.filter((role) => role.projectId === projectId);
  return grantsOf(
    there.map(({ role }) => role),
    'their-projects',
    caller.custom,
  );
}

/** Project data embedded in platform-wide model and adapter views still needs its own grant. */
export function usageScope(caller: Caller, permission: 'config.view' | 'experiment.view') {
  if (caller.admin) return {};
  const ids = new Set(caller.roles.map(({ projectId }) => projectId));
  return {
    projectId: { in: [...ids].filter((id) => projectGrants(caller, id)[permission] === 'yes') },
  };
}

// A conditional grant is insufficient for a project-wide read without an owner.
export function canViewAnswers(caller: Caller, projectId: string) {
  return (
    (platformGrants(caller)['answer.view'] ?? projectGrants(caller, projectId)['answer.view']) ===
    'yes'
  );
}

const callers = new WeakMap<Request, Caller>();

export function rememberCaller(request: Request, caller: Caller): void {
  callers.set(request, caller);
}

/** Gives a route handler the person calling it. */
export const CurrentCaller = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const caller = callers.get(context.switchToHttp().getRequest<Request>());
  if (!caller) throw new Error('This route is open without sign-in, so it has no caller');
  return caller;
});
