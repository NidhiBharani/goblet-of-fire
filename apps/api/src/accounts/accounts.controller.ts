import { demoId, demoLabel } from '../platform/demo-id.js';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  GoneException,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentCaller, platformGrants, projectGrants, type Caller } from '../access/caller.js';
import { IN_ANY_PROJECT, Needs, NeedsNoSignIn, NeedsOnlySignIn } from '../access/needs.js';
import { Database } from '../database/database.js';
import { Policy } from './policy.js';
import {
  newPasswordSchema,
  passwordLinkSchema,
  signInSchema,
  type NewPassword,
  type PasswordLink,
  type PasswordLinkOwner,
  type SessionAnswer,
  type SignIn,
} from './account.schema.js';
import { Accounts } from './accounts.js';
import { reasonToRefuse } from './passwords.js';
import { Sessions } from './sessions.js';
import { SignInLimit } from './sign-in-limit.js';

@Controller()
export class AccountsController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Accounts) private readonly accounts: Accounts,
    @Inject(Policy) private readonly policy: Policy,
    @Inject(SignInLimit) private readonly limit: SignInLimit,
    @Inject(Sessions) private readonly sessions: Sessions,
  ) {}

  @Post('session')
  @NeedsNoSignIn()
  @HttpCode(204)
  async signIn(
    @Body({ schema: signInSchema }) { email, password }: SignIn,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const settings = await this.policy.read();
    const { signInPauseMinutes: pause, signInTriesPerAccount: tries } = settings;
    const attempt = await this.limit.attempt(email, request.ip ?? '', settings);
    if (!attempt) {
      throw new HttpException(
        `Sign-in is paused after too many incorrect attempts. Try again in ${String(pause)} minutes.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const account = await this.accounts.withPassword(email, password);
    if (!account) {
      throw new UnauthorizedException(
        `Incorrect email or password. Sign-in pauses for ${String(pause)} minutes after ${String(tries)} incorrect attempts.`,
      );
    }
    await attempt.succeeded();
    await this.sessions.start(account, response);
  }

  /** Refused to an account with no role, which can read /account instead. */
  @Get('session')
  @Needs('project.view', IN_ANY_PROJECT)
  async readSession(@CurrentCaller() caller: Caller): Promise<SessionAnswer> {
    const { id, name, email, admin, roles } = caller;
    const names = caller.custom?.size
      ? await this.database.customRole.findMany({
          where: { id: { in: [...caller.custom.keys()] } },
          select: { id: true, name: true },
        })
      : [];
    const projects = await this.database.project.findMany({
      where: {
        archivedAt: null,
        ...(admin ? {} : { id: { in: [...roles.map(({ projectId }) => projectId), demoId] } }),
      },
      select: { id: true, name: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return {
      account: { id, name, email },
      ...(names.length
        ? { customRoleNames: Object.fromEntries(names.map((r) => [r.id, r.name])) }
        : {}),
      roles: admin ? ['admin'] : [...new Set(roles.map(({ role }) => role))],
      permissions: platformGrants(caller),
      projects: projects.map((project) => ({
        ...project,
        ...(project.id === demoId ? { demo: true, demoSource: demoLabel } : {}),
        permissions: projectGrants(caller, project.id),
      })),
    };
  }

  @Delete('session')
  @NeedsOnlySignIn()
  @HttpCode(204)
  async signOut(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.sessions.end(request, response);
  }

  // The token travels in the body, so it never reaches an access log.
  @Post('password-link/read')
  @NeedsNoSignIn()
  @HttpCode(200)
  async readPasswordLink(
    @Body({ schema: passwordLinkSchema }) { token }: PasswordLink,
  ): Promise<PasswordLinkOwner> {
    const owner = await this.accounts.ownerOfLink(token);
    if (!owner) throw linkIsGone();
    return { email: owner.email, passwordMinLength: (await this.policy.read()).passwordMinLength };
  }

  @Post('password-link/use')
  @NeedsNoSignIn()
  @HttpCode(204)
  async usePasswordLink(
    @Body({ schema: newPasswordSchema }) { token, password }: NewPassword,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    if (!(await this.accounts.ownerOfLink(token))) throw linkIsGone();
    const reason = reasonToRefuse(password, (await this.policy.read()).passwordMinLength);
    if (reason !== undefined) throw new BadRequestException(reason);
    const account = await this.accounts.setPassword(token, password);
    if (!account) throw linkIsGone();
    await this.sessions.start(account, response);
  }
}

function linkIsGone(): GoneException {
  return new GoneException(
    'This link has expired or was already used. Request a new password link or check the setup log.',
  );
}
