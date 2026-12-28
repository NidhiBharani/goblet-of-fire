import { requireLegacyConfig } from '../configs/create-config.js';
import { AdapterSettings } from '../configs/adapter-settings.js';
import { BadRequestException, Body, Controller, Get, Post, Param, Inject } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { z } from 'zod';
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
    const [authors, configs] = await Promise.all([
      this.database.account.findMany({
        where: { id: { in: answer.versions.flatMap((version) => version.savedById ?? []) } },
        select: { id: true, name: true },
      }),
      this.configsByProfileVersion(projectId, id),
    ]);
    const names = new Map(authors.map((account) => [account.id, account.name]));
    return {
      ...answer,
      versions: answer.versions.map((version) => ({
        ...version,
        author: names.get(version.savedById ?? '') ?? null,
        configCount: configs.get(version.versionId) ?? 0,
      })),
      harnessSupport: await this.adapters.profileSupport(
        this.database,
        answer.seedMemory?.text ?? '',
      ),
    };
  }

  /** Any version of a config counts, as one that is not the newest can still be live or rerun. */
  private async configsByProfileVersion(projectId: string, profileId: string) {
    const rows = z.array(z.object({ profileVersionId: z.guid(), count: z.int() })).parse(
      await this.database.$queryRaw`
        SELECT "profileVersionId", count(DISTINCT "configId")::int AS count
        FROM config_profile_versions
        WHERE "projectId"=${projectId}::uuid AND "profileId"=${profileId}::uuid AND "archivedAt" IS NULL
        GROUP BY "profileVersionId"`,
    );
    return new Map(rows.map((row) => [row.profileVersionId, row.count]));
  }

  @Post()
  @Needs('profile.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: createProfileSchema }) input: CreateProfile,
  ): Promise<ProfileAnswer> {
    return this.database.$transaction(async (tx) => {
      await requireLegacyConfig(tx, projectId);
      const harness = await tx.harnessBuild.findFirst({
        where: { name: input.harnessName, status: { installed: true } },
      });
      if (!harness) throw new BadRequestException('Choose an installed harness for this profile.');
      if (!('starter' in input)) return saveProfile(tx, projectId, caller.id, input);
      // The first version stays available even after the team changes its starter profile.
      const { instructions, seedMemoryVersionId, skillVersionIds } =
        await tx.behaviourProfileVersion.findFirstOrThrow({
          where: { profile: { projectId, name: input.starter }, number: 1 },
          orderBy: byCreation,
        });
      return saveProfile(tx, projectId, caller.id, {
        name: input.name,
        harnessName: input.harnessName,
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
