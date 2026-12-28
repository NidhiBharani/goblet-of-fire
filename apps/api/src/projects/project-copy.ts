import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { readConfigVersions, versionParts } from '../configs/config-versions.js';
import type { ConfigDestination } from './project.schema.js';
import { createHarnessConfig, createModelConfig } from '../configs/components.js';
import {
  harnessSettingsSchema,
  modelSettingsSchema,
  configSettingsSchema,
} from '../configs/config.schema.js';
import { lockProfiles } from '../configs/lock-profiles.js';
import { storeLockedConfig } from '../configs/create-config.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ProfileAnswer, SeedMemoryAnswer, SkillAnswer } from '../profiles/profile.schema.js';
import { describeProfile, saveProfile } from '../profiles/profiles.js';
import { describeSeedMemory, saveSeedMemory } from '../profiles/seed-memories.js';
import { describeSkill, saveSkill } from '../profiles/skills.js';
import { inProject, newest } from '../profiles/versions.js';
import { isId } from '../is-id.js';
import { makeTask } from '../tasks/tasks.controller.js';
import { readContent } from '../tasks/versions.js';
import { toJson } from '../database/to-json.js';

const reason = 'Copied into the project';

/** A single transaction copies exact dependencies, never references back to the source project. */
export class ProjectCopy {
  constructor(
    private readonly database: Prisma.TransactionClient,
    private readonly source: string,
    private readonly destination: string,
    private readonly savedById: string,
  ) {}

  private copySkill({ files }: SkillAnswer) {
    return saveSkill(this.database, this.destination, this.savedById, { files, reason });
  }
  private copySeed({ name, text }: SeedMemoryAnswer) {
    return saveSeedMemory(this.database, this.destination, this.savedById, { name, text, reason });
  }

  private async copyProfile(id: string): Promise<ProfileAnswer> {
    const version = await this.database.behaviourProfileVersion.findUnique({
      where: { id, profile: { projectId: this.source } },
      include: { profile: true },
    });
    if (!version) throw new NotFoundException();
    if (!version.profile.harnessName)
      throw new BadRequestException('Create a profile for one harness before copying it.');
    const { name, instructions, skills, seedMemory } = await describeProfile(
      this.database,
      version.profile,
      version,
    );
    const seed = seedMemory && (await this.copySeed(seedMemory));
    const skillVersionIds: string[] = [];
    for (const skill of skills) skillVersionIds.push((await this.copySkill(skill)).versionId);
    return saveProfile(this.database, this.destination, this.savedById, {
      name,
      harnessName: version.profile.harnessName,
      instructions,
      skillVersionIds,
      seedMemoryVersionId: seed?.versionId ?? null,
      reason,
    });
  }

  async task(id: string, taskSetId: string, key?: string) {
    const version =
      isId(id) &&
      (await this.database.taskVersion.findUnique({
        where: { id, task: { projectId: this.source, archivedAt: null } },
        include: { task: true },
      }));
    if (!version) throw new NotFoundException();
    const source = version.task;
    if (source.taskSetId === taskSetId)
      throw new ConflictException('Choose another task set for this copy.');
    const task = await makeTask(this.database, this.destination, this.savedById, {
      taskSetId,
      key: key ?? source.key,
      name: source.name,
      tags: { focus: source.focus, measures: source.measures },
    });
    return this.database.taskDraft.create({
      data: {
        taskId: task.id,
        accountId: this.savedById,
        source: 'written',
        content: toJson(readContent(version)),
      },
    });
  }

  private sourceItem(id: string | undefined) {
    return {
      ...(id ? inProject(this.source, id) : { projectId: this.source }),
      archivedAt: null,
    };
  }

  async skill(id: string | undefined, versionId?: string) {
    const version = await this.database.skillVersion.findFirst({
      where: { skill: this.sourceItem(id), ...(versionId ? { id: versionId } : {}) },
      orderBy: newest.orderBy,
      include: { skill: true },
    });
    if (!version) throw new NotFoundException();
    return this.copySkill(describeSkill(version.skill, version));
  }

  async seedMemory(id: string | undefined, versionId?: string) {
    const version = await this.database.seedMemoryVersion.findFirst({
      where: { seedMemory: this.sourceItem(id), ...(versionId ? { id: versionId } : {}) },
      orderBy: newest.orderBy,
      include: { seedMemory: true },
    });
    if (!version) throw new NotFoundException();
    return this.copySeed(describeSeedMemory(version.seedMemory, version));
  }

  async modelConfig(id: string, { name, versionId }: ConfigDestination) {
    const version = await this.database.modelConfigVersion.findFirst({
      where: { config: this.sourceItem(id), ...(versionId ? { id: versionId } : {}) },
      orderBy: newest.orderBy,
      include: { config: true },
    });
    if (!version) throw new NotFoundException();
    return createModelConfig(this.database, this.destination, this.savedById, {
      reason,
      name: name ?? version.config.name,
      modelEntryVersionId: version.modelEntryVersionId,
      settings: modelSettingsSchema.parse(version.settings),
    });
  }

  async harnessConfig(
    id: string,
    { name, versionId }: ConfigDestination,
    requireResourceEdit: () => void,
  ) {
    const version = await this.database.harnessConfigVersion.findFirst({
      where: { config: this.sourceItem(id), ...(versionId ? { id: versionId } : {}) },
      orderBy: newest.orderBy,
      include: { config: true },
    });
    if (!version) throw new NotFoundException();
    const settings = harnessSettingsSchema.parse(version.settings);
    // Within the same library the exact pins are already immutable. Other
    // projects need new histories for the referenced versions, including files.
    if (
      this.source !== this.destination &&
      (settings.skillVersionIds.length || settings.seedMemoryVersionId)
    ) {
      requireResourceEdit();
      const ids: string[] = [];
      for (const pin of settings.skillVersionIds)
        ids.push((await this.skill(undefined, pin)).versionId);
      settings.skillVersionIds = ids;
      if (settings.seedMemoryVersionId)
        settings.seedMemoryVersionId = (
          await this.seedMemory(undefined, settings.seedMemoryVersionId)
        ).versionId;
    }
    return createHarnessConfig(this.database, this.destination, this.savedById, {
      reason,
      name: name ?? version.config.name,
      harnessBuildId: version.harnessBuildId,
      settings,
    });
  }

  async profile(id: string) {
    const item = await this.database.behaviourProfile.findUnique({
      where: inProject(this.source, id),
      include: { versions: newest },
    });
    const version = item?.versions[0];
    if (!item || !version) throw new NotFoundException();
    return this.copyProfile(version.id);
  }

  async config(id: string) {
    const item = await this.database.config.findUnique({
      where: inProject(this.source, id),
      include: { versions: { ...newest, include: versionParts } },
    });
    const version = item?.versions[0];
    if (!item || !version || version.modelConfigVersionId) throw new NotFoundException();
    const { harnessBuild, modelEntry } = version;
    const settings = configSettingsSchema.parse(version.settings);
    await lockProfiles(this.database, this.source, settings.profiles, harnessBuild);
    if (settings.profiles.mode === 'named') {
      const profile = await this.copyProfile(settings.profiles.profileVersionId);
      settings.profiles.profileVersionId = profile.versionId;
    }
    const projectId = this.destination;
    const { id: configId } = await storeLockedConfig(this.database, {
      name: item.name,
      projectId,
      createdById: this.savedById,
      savedById: this.savedById,
      harnessBuild,
      modelEntry,
      settings,
      note: reason,
    });
    const [answer] = await readConfigVersions(this.database, { configId, config: { projectId } });
    if (!answer) throw new NotFoundException();
    return answer;
  }
}
