import { BadRequestException, Body, Controller, Get, Inject, Put } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentCaller, projectGrants, type Caller } from '../access/caller.js';
import { NeedsOnlySignIn } from '../access/needs.js';
import type { Permission } from '../access/permissions.js';
import { Database } from '../database/database.js';
import {
  emailChanges,
  emailChoice,
  emailKinds,
  type EmailChoice,
  type EmailKind,
} from './email.schema.js';

function offered(person: Caller, kind: EmailKind) {
  if (person.admin || emailKinds[kind].required) return true;
  const holds = (permission: Permission) =>
    person.roles.some((r) => projectGrants(person, r.projectId)[permission]);
  switch (kind) {
    case 'review_request':
      return holds('task.review');
    case 'review_outcome':
      return holds('task.edit');
    case 'experiment_status':
    case 'results_affected':
      return holds('experiment.run') || holds('experiment.control');
    case 'live_config_change':
      return holds('config.live');
    case 'shared_page':
      return holds('task.view') || holds('experiment.view') || holds('rubric.view');
    default:
      return false;
  }
}

@Controller('account/emails')
export class ChoicesController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  @NeedsOnlySignIn()
  async list(@CurrentCaller() caller: Caller): Promise<EmailChoice[]> {
    const disabled = await this.db.emailOptOut.findMany({ where: { accountId: caller.id } });
    return emailChoice.shape.kind.options
      .filter((k) => offered(caller, k))
      .map((kind) => ({
        kind,
        required: emailKinds[kind].required,
        on: !disabled.some((r) => r.kind === kind),
      }));
  }
  @Put()
  @NeedsOnlySignIn()
  async change(
    @CurrentCaller() caller: Caller,
    @Body({ schema: emailChanges }) changes: z.infer<typeof emailChanges>,
  ) {
    await this.db.$transaction(async (tx) => {
      for (const { kind, on } of changes) {
        if (!offered(caller, kind) || (!on && emailKinds[kind].required))
          throw new BadRequestException('This email choice is unavailable.');
        const data = { accountId: caller.id, kind };
        if (on) await tx.emailOptOut.deleteMany({ where: data });
        else
          await tx.emailOptOut.upsert({
            where: { accountId_kind: data },
            create: data,
            update: {},
          });
      }
    });
    return this.list(caller);
  }
}
