import { describeAgent } from '../agents/agents.controller.js';
import { NotFoundException } from '@nestjs/common';
import { readConfigVersions, versionParts } from '../configs/config-versions.js';
import { configSettingsSchema } from '../configs/config.schema.js';
import { storeLockedConfig } from '../configs/create-config.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ProfileAnswer, SeedMemoryAnswer, SkillAnswer } from '../profiles/profile.schema.js';
import { describeProfile, saveProfile } from '../profiles/profiles.js';
import { describeSeedMemory, saveSeedMemory } from '../profiles/seed-memories.js';
import { describeSkill, saveSkill } from '../profiles/skills.js';
import { inProject, newest } from '../profiles/versions.js';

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
      instructions,
      skillVersionIds,
      seedMemoryVersionId: seed?.versionId ?? null,
      reason,
    });
  }

  async skill(id: string) {
    const item = await this.database.skill.findUnique({
      where: inProject(this.source, id),
      include: { versions: newest },
    });
    const version = item?.versions[0];
    if (!item || !version) throw new NotFoundException();
    return this.copySkill(describeSkill(item, version));
  }

  async seedMemory(id: string) {
    const item = await this.database.seedMemory.findUnique({
      where: inProject(this.source, id),
      include: { versions: newest },
    });
    const version = item?.versions[0];
    if (!item || !version) throw new NotFoundException();
    return this.copySeed(describeSeedMemory(item, version));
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

  async agent(id: string) {
    const source = await this.database.agent.findUnique({ where: inProject(this.source, id) });
    if (!source) throw new NotFoundException();
    const profile = source.profileId && (await this.profile(source.profileId));
    const projectId = this.destination;
    await this.database
      .$executeRaw`SELECT 1 FROM "Project" WHERE id=${projectId}::uuid FOR NO KEY UPDATE`;
    const agents = await this.database.agent.findMany({
      where: { projectId },
      select: { name: true },
    });
    const names = new Set(agents.map((agent) => agent.name));
    let name = source.name;
    for (let n = 1; names.has(name); n++) name = source.name + ' (copy ' + String(n) + ')';
    const agent = await this.database.agent.create({
      data: {
        name,
        projectId,
        ownerId: this.savedById,
        createdById: this.savedById,
        profileId: profile ? profile.id : null,
      },
      include: { _count: { select: { tasks: true } } },
    });
    return describeAgent(agent);
  }

  async config(id: string) {
    const item = await this.database.config.findUnique({
      where: inProject(this.source, id),
      include: { versions: { ...newest, include: versionParts } },
    });
    const version = item?.versions[0];
    if (!item || !version) throw new NotFoundException();
    const { harnessBuild, modelEntry } = version;
    const settings = configSettingsSchema.parse(version.settings);
    if (settings.profiles.mode === 'named') {
      const profile = await this.copyProfile(settings.profiles.profileVersionId);
      settings.profiles.profileVersionId = profile.versionId;
    } else {
      const copied = new Map<string, ProfileAnswer>();
      for (const locked of settings.profiles.versions) {
        const source = await this.database.agent.findUnique({
          where: inProject(this.source, locked.agentId),
        });
        if (!source) throw new NotFoundException();
        const profile =
          copied.get(locked.profileVersionId) ?? (await this.copyProfile(locked.profileVersionId));
        copied.set(locked.profileVersionId, profile);
        // Use the destination's tasks for that kind of work. Leave its agent's own profile alone.
        const projectId = this.destination;
        const name = source.name;
        const agent = await this.database.agent.upsert({
          where: { projectId_name: { projectId, name } },
          create: {
            name,
            profileId: profile.id,
            ownerId: this.savedById,
            createdById: this.savedById,
            projectId,
          },
          update: {},
        });
        locked.agentId = agent.id;
        locked.profileVersionId = profile.versionId;
      }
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
