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
import { ACCESS, IN_ANY_PROJECT, type Access, type FindTarget, type Target } from './needs.js';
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

    const { permission, target } = access;
    if (typeof target === 'function') {
      await this.checkTarget(caller, permission, target, request.params);
    } else if (!holdsSomewhere(caller, permission, target === IN_ANY_PROJECT)) {
      throw refusal(permission);
    }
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

  private async checkTarget(
    caller: Caller,
    permission: Permission,
    find: FindTarget,
    params: Record<string, string>,
  ): Promise<void> {
    const target = await find(params, this.database);
    if (!target) {
      // Only someone who may see everything learns that it does not exist.
      throw caller.admin ? new NotFoundException('There is nothing here.') : refusal(permission);
    }
    const grants = [platformGrants(caller), projectGrants(caller, target.projectId)];
    if (!grants.some((held) => covers(held[permission], caller, target))) throw refusal(permission);
  }
}

function covers(grant: Grant | undefined, caller: Caller, { ownerId }: Target): boolean {
  if (grant === 'yes') return true;
  if (grant === undefined || ownerId === undefined) return false;
  return (grant === 'own') === (ownerId === caller.id);
}

function holdsSomewhere(caller: Caller, permission: Permission, inAnyProject: boolean): boolean {
  if (platformGrants(caller)[permission] === 'yes') return true;
  return (
    inAnyProject &&
    caller.roles.some(({ projectId }) => projectGrants(caller, projectId)[permission] === 'yes')
  );
}

/** Names the permission, so the person knows what to ask an admin for. */
function refusal(permission: Permission): ForbiddenException {
  return new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    message: 'Your role does not include this.',
    permission,
  });
}
