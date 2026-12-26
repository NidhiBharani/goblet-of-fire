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
import { Rules } from './rules.js';
import { ruleSchema, type RequestsAnswer } from './rules.schema.js';

/** The control interface, for the orchestrator. */
@Controller('rules')
export class RulesController {
  constructor(@Inject(Rules) private readonly rules: Rules) {}

  @Post()
  @HttpCode(204)
  set(@Body() body: unknown): void {
    const terms = ruleSchema.safeParse(body);
    if (!terms.success) throw new BadRequestException(z.prettifyError(terms.error));
    if (!this.rules.set(terms.data)) {
      throw new ConflictException('This attempt or its network already has a rule.');
    }
  }

  @Get(':attempt/requests')
  read(@Param('attempt') attempt: string): RequestsAnswer {
    const rule = this.rules.find(attempt);
    if (!rule) throw new NotFoundException('No attempt with this name has a rule.');
    return rule.read();
  }

  @Delete(':attempt')
  @HttpCode(204)
  remove(@Param('attempt') attempt: string): void {
    this.rules.remove(attempt);
  }
}

@Controller('health')
export class HealthController {
  @Get()
  read(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
