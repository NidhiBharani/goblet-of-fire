import { checkWrite } from '../platform/project-state.js';
import {
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Sessions } from '../accounts/sessions.js';
import { answerInTime } from '../answer-in-time.js';
import { Database } from '../database/database.js';
import { platformGrants, projectGrants, rememberCaller, type Caller } from './caller.js';
import { ACCESS, IN_ANY_PROJECT, type Access, type Target } from './needs.js';
import type { Grant, Permission } from './permissions.js';

/** Stands in front of every route, and opens only those that say who may use them. */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Database) private readonly database: Database,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.get<Access | undefined>(ACCESS, context.getHandler());
    if (access === 'no-sign-in') return true;

    const request = context.switchToHttp().getRequest<Request<Record<string, string>>>();
    const caller = await this.findCaller(request);
    if (!caller) throw new UnauthorizedException('Sign in to continue.');
    rememberCaller(request, caller);
    if (access === 'only-sign-in') return true;
    if (!access) throw new ForbiddenException('This route names no permission.');

    const { permissions, target } = access;
    if (typeof target === 'function') {
      const found = await target(request.params, this.database);
      for (const permission of permissions) checkTarget(caller, permission, found);
      await checkWrite(this.database, request);
      return true;
    }
    for (const permission of permissions) {
      if (!holdsSomewhere(caller, permission, target === IN_ANY_PROJECT)) {
        throw refusal(permission);
      }
    }
    await checkWrite(this.database, request);
    return true;
  }

  private async findCaller(request: Request): Promise<Caller | undefined> {
    try {
      return await answerInTime(this.sessions.find(request));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`Cannot check who is signed in: ${reason}`);
      throw new ServiceUnavailableException({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        message: 'PostgreSQL is not reachable.',
        notReachable: 'postgresql',
      });
    }
  }
}

export function checkTarget(
  caller: Caller,
  permission: Permission,
  target: Target | undefined,
): void {
  if (!target) {
    // Only someone who may see everything learns that it does not exist.
    throw caller.admin ? new NotFoundException('There is nothing here.') : refusal(permission);
  }
  const grants = [platformGrants(caller), projectGrants(caller, target.projectId)].map(
    (held) => held[permission],
  );
  if (grants.some((grant) => covers(grant, caller, target))) return;
  const onlyOwn = grants.includes('own') && target.ownerId !== undefined;
  throw refusal(permission, onlyOwn ? 'Only the owner or an admin can do this.' : undefined);
}

export function covers(grant: Grant | undefined, caller: Caller, { ownerId }: Target): boolean {
  if (grant === 'yes') return true;
  if (grant === undefined || ownerId === undefined) return false;
  return (grant === 'own') === (ownerId === caller.id);
}

function holdsSomewhere(caller: Caller, permission: Permission, inAnyProject: boolean): boolean {
  if (platformGrants(caller)[permission] === 'yes') return true;
  return (
    inAnyProject &&
    caller.roles.some(({ projectId }) =>
      permission === 'item.archive'
        ? !!projectGrants(caller, projectId)[permission]
        : projectGrants(caller, projectId)[permission] === 'yes',
    )
  );
}

/** Names the permission, so the person knows what to ask an admin for. */
function refusal(
  permission: Permission,
  message = 'Your role does not include this.',
): ForbiddenException {
  return new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    message,
    permission,
  });
}
