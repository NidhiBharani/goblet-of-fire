import {
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Sessions } from '../accounts/sessions.js';
import { rememberCaller } from './caller.js';
import { ACCESS, type Access } from './needs.js';

/** Stands in front of every route. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(Sessions) private readonly sessions: Sessions,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.get<Access | undefined>(ACCESS, context.getHandler());
    if (access === 'no-sign-in') return true;

    const request = context.switchToHttp().getRequest<Request>();
    const caller = await this.sessions.find(request);
    if (!caller) throw new UnauthorizedException('Sign in to continue.');
    rememberCaller(request, caller);
    return true;
  }
}
