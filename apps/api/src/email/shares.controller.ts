import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  UnprocessableEntityException,
} from '@nestjs/common';
import { customRoles } from '../platform/roles.js';
import { z } from 'zod';
import { checkTarget, covers } from '../access/access.guard.js';
import { CurrentCaller, platformGrants, projectGrants, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { Emails } from './emails.js';
import {
  pageSchema,
  shareSchema,
  type Page,
  type Recipient,
  type Share,
  type ShareAnswer,
  type ShareStatus,
} from './email.schema.js';

const pages = {
  task: { permission: 'task.view', path: (id: string) => 'tasks/' + id },
  review: { permission: 'rubric.view', path: (id: string) => 'reviews/' + id },
  report: { permission: 'experiment.view', path: (id: string) => 'experiments/' + id + '/report' },
  trial: { permission: 'experiment.view', path: (id: string) => 'trials/' + id },
} as const;

async function recipients(
  tx: Prisma.TransactionClient,
  caller: Caller,
  projectId: string,
  { type, id }: Page,
  engineersOnly = false,
): Promise<Recipient[]> {
  const { permission } = pages[type];
  const report =
    type === 'report'
      ? await tx.experiment.findFirst({ where: { id, projectId }, select: { ownerId: true } })
      : null;
  const target = { projectId, ...report };
  checkTarget(caller, permission, target);
  const select = { id: true } as const;
  const where = { id, projectId };
  if (
    type === 'task' &&
    !(await tx.taskVersion.findFirst({ where: { id, task: { projectId } }, select }))
  )
    throw new NotFoundException();
  if (type === 'trial' && !(await tx.trial.findFirst({ where, select })))
    throw new NotFoundException();
  if (type === 'report' && !report) throw new NotFoundException();
  if (type === 'review' && !(await tx.taskReview.findFirst({ where, select })))
    throw new NotFoundException();
  const people = await tx.account.findMany({
    where: {
      deactivatedAt: null,
      emailConfirmedAt: { not: null },
      OR: [{ admin: true }, { roles: { some: { projectId } } }],
    },
    select: {
      id: true,
      name: true,
      email: true,
      admin: true,
      roles: { where: { projectId }, select: { projectId: true, role: true } },
    },
    orderBy: { name: 'asc' },
  });
  const custom = await customRoles(
    tx,
    people.flatMap((p) => p.roles),
  );
  return people
    .filter((p) => !engineersOnly || p.roles.some((r) => r.role === 'engineer'))
    .filter(
      (person) =>
        platformGrants(person)[permission] === 'yes' ||
        covers(projectGrants({ ...person, custom }, projectId)[permission], person, target),
    )
    .map(({ id, name, email }) => ({ id, name, email }));
}

@Controller('projects/:projectId')
export class SharesController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  @Get('share-recipients')
  @Needs('email.send', projectInAddress)
  list(
    @CurrentCaller() caller: Caller,
    @Param('projectId') projectId: string,
    @Query() query: unknown,
  ) {
    const page = pageSchema.extend({ role: z.literal('engineer').optional() }).safeParse(query);
    if (!page.success) throw new BadRequestException('Choose a page to share.');
    return recipients(this.db, caller, projectId, page.data, page.data.role === 'engineer');
  }

  @Post('shares')
  @Needs('email.send', projectInAddress)
  @HttpCode(202)
  async share(
    @CurrentCaller() caller: Caller,
    @Param('projectId') projectId: string,
    @Body({ schema: shareSchema }) input: Share,
  ): Promise<ShareAnswer> {
    return this.db.$transaction(async (tx) => {
      const eligible = await recipients(tx, caller, projectId, input);
      const to = eligible.find((person) => person.id === input.toAccountId);
      if (!to) throw new UnprocessableEntityException('Choose a person who can open this page.');
      const path = '/projects/' + projectId + '/' + pages[input.type].path(input.id);
      const link = new URL(path, this.settings.publicUrl);
      if (input.type === 'report' && input.version !== undefined) {
        const published = await tx.reportVersion.findFirst({
          where: { experimentId: input.id, number: input.version },
          select: { number: true },
        });
        if (!published) throw new NotFoundException();
        link.searchParams.set('version', String(input.version));
        if (input['awaiting-diagnosis'] === 'left-out')
          link.searchParams.set('awaiting-diagnosis', 'left-out');
      }
      const queued = await Emails.queue(tx, {
        kind: 'shared_page',
        projectId,
        senderId: caller.id,
        to: to.email,
        text: `${caller.name} shared a ${input.type} with you.\n${input.message}\n${link.href}`,
      });
      if (!queued.id) throw new UnprocessableEntityException();
      return { id: queued.id };
    });
  }

  @Get('shares/:id')
  @Needs('email.send', projectInAddress)
  async sent(
    @CurrentCaller() caller: Caller,
    @Param('projectId') projectId: string,
    @Param('id') id: string,
  ): Promise<ShareStatus> {
    const row = isId(id)
      ? await this.db.email.findFirst({
          where: { id, senderId: caller.id, projectId, kind: 'shared_page' },
          select: { state: true, tries: true },
        })
      : null;
    if (!row || (row.state !== 'waiting' && row.state !== 'sent' && row.state !== 'failed'))
      throw new NotFoundException();
    return { state: row.state, tries: row.tries };
  }
}
