import { Body, Controller, Get, Post, Param, Inject } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { skillUploadSchema, type SkillUpload, type SkillAnswer } from './profile.schema.js';
import { describeSkill, saveSkill } from './skills.js';
import { byCreation, detail, inProject, newest } from './versions.js';

@Controller('projects/:projectId/skills')
export class SkillsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  @Needs('config.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<SkillAnswer[]> {
    const items = await this.database.skill.findMany({
      where: { projectId, archivedAt: null },
      include: { versions: newest },
      orderBy: byCreation,
    });
    return items.flatMap((item) => item.versions.map((version) => describeSkill(item, version)));
  }

  @Get(':id')
  @Needs('config.view', projectInAddress)
  async read(@Param('projectId') projectId: string, @Param('id') id: string) {
    const item = await this.database.skill.findUnique({
      where: inProject(projectId, id),
      include: { versions: { orderBy: { number: 'desc' } } },
    });
    return detail(item?.versions.map((version) => describeSkill(item, version)) ?? []);
  }

  @Post()
  @Needs('profile.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: skillUploadSchema }) input: SkillUpload,
  ): Promise<SkillAnswer> {
    return this.database.$transaction((tx) => saveSkill(tx, projectId, caller.id, input));
  }

  @Post(':id/versions')
  @Needs('profile.edit', projectInAddress)
  async save(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: skillUploadSchema }) input: SkillUpload,
  ): Promise<SkillAnswer> {
    return this.database.$transaction((tx) => saveSkill(tx, projectId, caller.id, input, id));
  }
}
