import {
  BadRequestException,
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
} from '@nestjs/common';
import { z } from 'zod';
import { Attempts, type Attempt } from './attempts.js';
import { taskStepSchema, termsSchema, type AttemptRecord } from './attempts.schema.js';

/** The issuing and recording interface, for the orchestrator. */
@Controller('attempts')
export class AttemptsController {
  constructor(@Inject(Attempts) private readonly attempts: Attempts) {}

  @Post()
  issue(@Body() body: unknown): { trial_token: string } {
    const terms = termsSchema.safeParse(body);
    if (!terms.success) throw new BadRequestException(z.prettifyError(terms.error));
    const token = this.attempts.issue(terms.data);
    if (token === undefined) throw new ConflictException('This attempt already has a token.');
    return { trial_token: token };
  }

  @Post(':attempt/task-steps')
  @HttpCode(204)
  advance(@Param('attempt') name: string, @Body() body: unknown): void {
    const next = taskStepSchema.safeParse(body);
    if (!next.success) throw new BadRequestException(z.prettifyError(next.error));
    if (!this.find(name).advance(next.data))
      throw new ConflictException('Cannot start this TaskStep.');
  }

  @Get(':attempt')
  read(@Param('attempt') name: string): AttemptRecord {
    return this.find(name).read();
  }

  /** Revokes the token, ends the calls still open and answers with the final record. */
  @Delete(':attempt/token')
  async revoke(@Param('attempt') name: string): Promise<AttemptRecord> {
    const attempt = this.find(name);
    await this.attempts.revoke(attempt);
    return attempt.read();
  }

  /** Drops the record once it is saved elsewhere. An attempt that is already gone is no error. */
  @Delete(':attempt')
  @HttpCode(204)
  async forget(@Param('attempt') name: string): Promise<void> {
    const attempt = this.attempts.find(name);
    if (!attempt) return;
    await this.attempts.revoke(attempt);
    this.attempts.forget(name);
  }

  private find(name: string): Attempt {
    const attempt = this.attempts.find(name);
    if (!attempt) throw new NotFoundException('No attempt has this name.');
    return attempt;
  }
}
