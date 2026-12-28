import { AdapterSettings } from '../configs/adapter-settings.js';
import { Body, Controller, Get, Post, Param, Inject } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  newSeedMemorySchema,
  type NewSeedMemory,
  seedMemoryChangeSchema,
  type SeedMemoryChange,
  type SeedMemoryAnswer,
} from './profile.schema.js';
import { describeSeedMemory, saveSeedMemory } from './seed-memories.js';
import { byCreation, detail, inProject, newest } from './versions.js';

@Controller('projects/:projectId/seed-memories')
export class SeedMemoriesController {
  constructor(
    @Inject(AdapterSettings) private readonly adapters: AdapterSettings,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Get()
  @Needs('config.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<SeedMemoryAnswer[]> {
    const items = await this.database.seedMemory.findMany({
      where: { projectId, archivedAt: null },
      include: { versions: newest },
      orderBy: byCreation,
    });
    return items.flatMap((item) =>
      item.versions.map((version) => describeSeedMemory(item, version)),
    );
  }

  @Get(':id')
  @Needs('config.view', projectInAddress)
  async read(@Param('projectId') projectId: string, @Param('id') id: string) {
    const item = await this.database.seedMemory.findUnique({
      where: inProject(projectId, id),
      include: { versions: { orderBy: { number: 'desc' } } },
    });
    const answer = detail(item?.versions.map((version) => describeSeedMemory(item, version)) ?? []);
    return {
      ...answer,
      harnessSupport: await this.adapters.profileSupport(this.database, answer.text),
    };
  }

  @Post()
  @Needs('profile.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: newSeedMemorySchema }) input: NewSeedMemory,
  ): Promise<SeedMemoryAnswer> {
    return this.database.$transaction((tx) => saveSeedMemory(tx, projectId, caller.id, input));
  }

  @Post(':id/versions')
  @Needs('profile.edit', projectInAddress)
  async save(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: seedMemoryChangeSchema }) input: SeedMemoryChange,
  ): Promise<SeedMemoryAnswer> {
    return this.database.$transaction((tx) => saveSeedMemory(tx, projectId, caller.id, input, id));
  }
}
