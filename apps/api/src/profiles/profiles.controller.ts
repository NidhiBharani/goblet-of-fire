import { Body, Controller, Get, Post, Param, Inject } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  newProfileSchema,
  type NewProfile,
  profileChangeSchema,
  type ProfileChange,
  type ProfileAnswer,
} from './profile.schema.js';
import { describeProfile, saveProfile } from './profiles.js';
import { byCreation, detail, inProject, newest } from './versions.js';

@Controller('projects/:projectId/profiles')
export class ProfilesController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  @Needs('config.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<ProfileAnswer[]> {
    const items = await this.database.behaviourProfile.findMany({
      where: { projectId },
      include: { versions: newest },
      orderBy: byCreation,
    });
    return Promise.all(
      items.flatMap((item) =>
        item.versions.map((version) => describeProfile(this.database, item, version)),
      ),
    );
  }

  @Get(':id')
  @Needs('config.view', projectInAddress)
  async read(@Param('projectId') projectId: string, @Param('id') id: string) {
    const item = await this.database.behaviourProfile.findUnique({
      where: inProject(projectId, id),
      include: { versions: { orderBy: { number: 'desc' } } },
    });
    return detail(
      await Promise.all(
        item?.versions.map((version) => describeProfile(this.database, item, version)) ?? [],
      ),
    );
  }

  @Post()
  @Needs('profile.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: newProfileSchema }) input: NewProfile,
  ): Promise<ProfileAnswer> {
    return this.database.$transaction((tx) => saveProfile(tx, projectId, caller.id, input));
  }

  @Post(':id/versions')
  @Needs('profile.edit', projectInAddress)
  async save(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: profileChangeSchema }) input: ProfileChange,
  ): Promise<ProfileAnswer> {
    return this.database.$transaction((tx) => saveProfile(tx, projectId, caller.id, input, id));
  }
}
