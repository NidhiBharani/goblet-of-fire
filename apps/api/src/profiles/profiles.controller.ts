import { AdapterSettings } from '../configs/adapter-settings.js';
import { Body, Controller, Get, Post, Param, Inject } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  createProfileSchema,
  type CreateProfile,
  profileChangeSchema,
  type ProfileChange,
  type ProfileAnswer,
} from './profile.schema.js';
import { describeProfile, saveProfile } from './profiles.js';
import { byCreation, detail, inProject, newest } from './versions.js';

@Controller('projects/:projectId/profiles')
export class ProfilesController {
  constructor(
    @Inject(AdapterSettings) private readonly adapters: AdapterSettings,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Get()
  @Needs('config.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<ProfileAnswer[]> {
    const items = await this.database.behaviourProfile.findMany({
      where: { projectId, archivedAt: null },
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
    const answer = detail(
      await Promise.all(
        item?.versions.map((version) => describeProfile(this.database, item, version)) ?? [],
      ),
    );
    return {
      ...answer,
      harnessSupport: await this.adapters.profileSupport(
        this.database,
        answer.seedMemory?.text ?? '',
      ),
    };
  }

  @Post()
  @Needs('profile.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: createProfileSchema }) input: CreateProfile,
  ): Promise<ProfileAnswer> {
    return this.database.$transaction(async (tx) => {
      if (!('starter' in input)) return saveProfile(tx, projectId, caller.id, input);
      // The first version stays available even after the team changes its starter profile.
      const { instructions, seedMemoryVersionId, skillVersionIds } =
        await tx.behaviourProfileVersion.findFirstOrThrow({
          where: { profile: { projectId, name: input.starter }, number: 1 },
          orderBy: byCreation,
        });
      return saveProfile(tx, projectId, caller.id, {
        name: input.name,
        reason: input.reason,
        instructions,
        seedMemoryVersionId,
        skillVersionIds,
      });
    });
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
