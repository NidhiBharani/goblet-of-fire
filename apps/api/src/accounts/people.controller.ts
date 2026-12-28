import { CurrentCaller, type Caller } from '../access/caller.js';
import { roleName } from '../platform/roles.js';
import { recordActivity } from '../platform/activity.js';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { SETTINGS, type Settings } from '../settings.js';
import { Database } from '../database/database.js';
import { Emails } from '../email/emails.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  adminSchema,
  rolesSchema,
  handOverSchema,
  type HandOver,
  type ProjectRoleName,
} from './account.schema.js';
import {
  changeAccess,
  findPerson,
  handOver,
  lockPeople,
  owned,
  people,
  projectName,
} from './people.js';
import { stateOf } from './policy.js';
import { removeExpired } from './registration.js';

@Controller()
export class PeopleController {
  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(Database) private readonly db: Database,
  ) {}
  @Get('projects/:projectId/people')
  @Needs('user.view', projectInAddress)
  members(@Param('projectId') projectId: string) {
    return people(this.db, projectId);
  }

  @Put('projects/:projectId/people/:accountId')
  @Needs('user.manage')
  @HttpCode(204)
  async setRoles(
    @CurrentCaller() caller: Caller,
    @Param('projectId') projectId: string,
    @Param('accountId') accountId: string,
    @Body({ schema: rolesSchema }) input: { roles: ProjectRoleName[] },
  ) {
    await this.db.$transaction(async (tx) => {
      await lockPeople(tx);
      const project = await projectName(tx, projectId);
      const person = await findPerson(tx, accountId);
      if (!person.emailConfirmedAt) throw new ConflictException('Wait for email confirmation.');
      const roles = [...new Set(input.roles)];
      const previous = person.roles.filter((r) => r.projectId === projectId).map((r) => r.role);
      const names = await Promise.all(roles.map((r) => roleName(tx, r)));
      for (const role of new Set([...previous, ...roles])) {
        if (previous.includes(role) === roles.includes(role)) continue;
        await recordActivity(tx, {
          accountId: caller.id,
          action: roles.includes(role) ? 'role_given' : 'role_removed',
          targetKind: 'account',
          targetId: accountId,
          targetName: person.name,
          projectId,
          detail: await roleName(tx, role),
        });
      }
      await tx.projectRole.deleteMany({ where: { projectId, accountId } });
      if (roles.length)
        await tx.projectRole.createMany({
          data: roles.map((role) => ({ role, accountId, projectId })),
        });
      await Emails.queue(tx, {
        kind: 'access_change',
        to: person.email,
        text: `Your roles in ${project}: ${names.join(', ') || 'none'}.`,
      });
    });
  }

  @Get('accounts')
  @Needs('user.manage')
  async accounts() {
    await removeExpired(this.db);
    return people(this.db);
  }

  @Put('accounts/:accountId/admin')
  @Needs('user.manage')
  @HttpCode(204)
  admin(
    @CurrentCaller() caller: Caller,
    @Param('accountId') id: string,
    @Body({ schema: adminSchema }) change: { admin: boolean },
  ) {
    return this.db.$transaction((tx) =>
      changeAccess(tx, caller.id, id, change, this.settings.publicUrl),
    );
  }

  @Post('accounts/:accountId/deactivate')
  @Needs('user.manage')
  @HttpCode(204)
  deactivate(@CurrentCaller() caller: Caller, @Param('accountId') id: string) {
    return this.db.$transaction((tx) =>
      changeAccess(tx, caller.id, id, { deactivate: true }, this.settings.publicUrl),
    );
  }

  @Post('accounts/:accountId/activate')
  @Needs('user.manage')
  @HttpCode(204)
  activate(@CurrentCaller() caller: Caller, @Param('accountId') id: string) {
    return this.db.$transaction((tx) =>
      changeAccess(tx, caller.id, id, { deactivate: false }, this.settings.publicUrl),
    );
  }

  @Post('accounts/:accountId/decline')
  @Needs('user.manage')
  @HttpCode(204)
  async decline(@Param('accountId') id: string) {
    await this.db.$transaction(async (tx) => {
      await lockPeople(tx);
      const person = await findPerson(tx, id);
      if (stateOf(person) !== 'pending' || (await owned(tx, id)).items.length)
        throw new ConflictException('Only a pending sign-up can be declined.');
      await tx.session.deleteMany({ where: { accountId: id } });
      await tx.passwordLink.deleteMany({ where: { accountId: id } });
      await tx.account.delete({ where: { id } });
      await Emails.queue(tx, {
        kind: 'access_change',
        to: person.email,
        intro: 'Thank you for requesting access.',
        text: 'We are unable to approve your request at this time.',
      });
    });
  }

  @Get('accounts/:accountId/owned')
  @Needs('user.manage')
  list(@Param('accountId') id: string) {
    return owned(this.db, id);
  }

  @Post('accounts/:accountId/hand-over')
  @Needs('user.manage')
  @HttpCode(204)
  transfer(
    @CurrentCaller() caller: Caller,
    @Param('accountId') id: string,
    @Body({ schema: handOverSchema }) input: HandOver,
  ) {
    return this.db.$transaction((tx) => handOver(tx, caller.id, id, input));
  }
}
