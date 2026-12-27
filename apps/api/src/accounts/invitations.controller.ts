import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs, NeedsNoSignIn } from '../access/needs.js';
import {
  acceptSchema,
  inviteSchema,
  passwordLinkSchema,
  type Accept,
  type Invite,
  type PasswordLink,
  type InvitationDetails,
} from './account.schema.js';
import { Invitations } from './invitations.js';
import { Sessions } from './sessions.js';

@Controller()
export class InvitationsController {
  constructor(
    @Inject(Invitations) private readonly invitations: Invitations,
    @Inject(Sessions) private readonly sessions: Sessions,
  ) {}
  @Get('invitations')
  @Needs('user.manage')
  list() {
    return this.invitations.list();
  }

  @Post('invitations')
  @Needs('user.manage')
  invite(@CurrentCaller() caller: Caller, @Body({ schema: inviteSchema }) input: Invite) {
    return this.invitations.invite(caller.name, input);
  }

  @Post('invitations/:id/send-again')
  @Needs('user.manage')
  again(@Param('id') id: string) {
    return this.invitations.again(id);
  }

  @Delete('invitations/:id')
  @Needs('user.manage')
  @HttpCode(204)
  cancel(@Param('id') id: string) {
    return this.invitations.cancel(id);
  }

  @Post('invitation/read')
  @NeedsNoSignIn()
  @HttpCode(200)
  read(@Body({ schema: passwordLinkSchema }) { token }: PasswordLink): Promise<InvitationDetails> {
    return this.invitations.read(token);
  }

  @Post('invitation/use')
  @NeedsNoSignIn()
  @HttpCode(204)
  async use(
    @Body({ schema: acceptSchema }) input: Accept,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.sessions.start(await this.invitations.accept(input), response);
  }
}
