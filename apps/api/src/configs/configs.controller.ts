import { requireBuild } from '../adapters/builds.js';
import { checkConfig, refuseInvalid } from '../capabilities/check-config.js';
import { AdapterSettings } from './adapter-settings.js';
import { compareConfigs } from './config-difference.js';
import { saveConfigChanges } from './save-config-changes.js';
import {
  Body,
  Query,
  BadRequestException,
  Post,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { describeVersion, readConfigVersions, versionParts } from './config-versions.js';
import { parseComparisonResult } from '@goblet/contracts';
import { runQuery } from '../trail/trail.schema.js';
import type { z } from 'zod';
import { platformGrants, projectGrants, CurrentCaller, type Caller } from '../access/caller.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import { reasonOverLimit } from '../experiment-limits/over-limit.js';
import { createConfig } from './create-config.js';
import {
  configChangeSchema,
  type ConfigChange,
  newConfigSchema,
  type NewConfig,
  type ConfigSummary,
  type ConfigVersionAnswer,
} from './config.schema.js';

@Controller('projects/:projectId')
export class ConfigsController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AdapterSettings) private readonly adapters: AdapterSettings,
    @Inject(ExperimentLimitsStore) private readonly limits: ExperimentLimitsStore,
  ) {}

  /** A verdict belongs to a comparison. Show the latest completed comparison for each version. */
  @Get('config-coverage')
  @Needs('config.view', projectInAddress)
  async coverage(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: runQuery }) query: z.infer<typeof runQuery>,
  ) {
    const visible =
      platformGrants(caller)['experiment.view'] === 'yes' ||
      projectGrants(caller, projectId)['experiment.view'] === 'yes';
    const [versions, profiles, authors, tested, results] = await Promise.all([
      readConfigVersions(this.database, { config: { projectId } }),
      this.database.behaviourProfileVersion.findMany({
        where: { profile: { projectId } },
        select: {
          id: true,
          number: true,
          profileId: true,
          seedMemoryVersionId: true,
          profile: { select: { name: true } },
        },
        orderBy: { number: 'desc' },
      }),
      this.database.configVersion.findMany({
        where: { config: { projectId } },
        select: {
          id: true,
          savedBy: { select: { name: true } },
          modelEntry: { select: { state: true } },
        },
      }),
      visible
        ? this.database.trial.groupBy({
            by: ['configVersionId'],
            where: { projectId, result: { not: null } },
          })
        : [],
      visible
        ? this.database.experimentResults.findMany({
            where: { experiment: { projectId, state: 'completed' } },
            select: {
              experiment: {
                select: {
                  name: true,
                  runs: { select: { number: true }, take: 1, orderBy: { number: 'desc' } },
                },
              },
              awaitingDiagnosis: true,
              countedAsFailures: true,
              leftOut: true,
            },
          })
        : [],
    ]);
    const details = new Map(authors.map((row) => [row.id, row]));
    const tried = new Set(tested.map((row) => row.configVersionId));
    const latest = new Map<string, { verdict: string; experiment: string }>();
    let awaitingDiagnosis = 0;
    for (const row of results.sort(
      (a, b) => (a.experiment.runs[0]?.number ?? 0) - (b.experiment.runs[0]?.number ?? 0),
    )) {
      awaitingDiagnosis += row.awaitingDiagnosis;
      const form = parseComparisonResult(
        query['awaiting-diagnosis'] === 'left-out' ? row.leftOut : row.countedAsFailures,
      );
      for (const c of form.comparisons)
        latest.set(c.config, { verdict: c.verdict, experiment: row.experiment.name });
    }
    return {
      awaitingDiagnosis,
      profiles: profiles.map((p) => ({
        id: p.id,
        profileId: p.profileId,
        name: p.profile.name,
        number: p.number,
        seeded: !!p.seedMemoryVersionId,
      })),
      versions: versions.map((v) => {
        const row = details.get(v.versionId);
        return {
          ...v,
          author: row?.savedBy?.name ?? null,
          modelState: row?.modelEntry.state ?? 'unknown',
          tested: visible ? tried.has(v.versionId) : null,
          verdict: null,
          experiment: null,
          ...latest.get(v.versionId),
        };
      }),
    };
  }

  @Get('configs')
  @Needs('config.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<ConfigSummary[]> {
    const configs = await this.database.config.findMany({
      where: { projectId },
      include: { versions: { include: versionParts, orderBy: { number: 'desc' }, take: 1 } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return configs.flatMap(({ versions }) => versions.map(describeVersion));
  }

  @Post('configs')
  @Needs('config.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: newConfigSchema }) input: NewConfig,
  ): Promise<ConfigVersionAnswer> {
    const { name, harnessBuildId, modelEntryId, settings, reason } = input;
    const [known, modelEntry, limits] = await Promise.all([
      this.database.harnessBuild.findUnique({ where: { id: harnessBuildId } }),
      this.database.modelEntry.findUnique({ where: { id: modelEntryId } }),
      this.limits.read(),
    ]);
    if (!known || !modelEntry)
      throw new BadRequestException(
        'Choose an installed harness build and an existing model entry.',
      );
    const over = reasonOverLimit(limits, 'tokensPerTrial', settings.tokenBudget);
    if (over) throw new BadRequestException(over);
    const config = await this.database.$transaction(async (tx) =>
      createConfig(tx, {
        projectId,
        createdById: caller.id,
        savedById: caller.id,
        adapters: this.adapters,
        name,
        harnessBuild: await requireBuild(tx, harnessBuildId),
        modelEntry,
        settings,
        note: reason,
      }),
    );
    return this.latest(projectId, config.id);
  }

  @Post('configs/:configId/versions')
  @Needs('config.edit', projectInAddress)
  async save(
    @Param('projectId') projectId: string,
    @Param('configId') configId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: configChangeSchema }) change: ConfigChange,
  ): Promise<ConfigVersionAnswer> {
    const { configVersionId } = change;
    const from =
      isId(configId) &&
      (await this.database.configVersion.findUnique({
        where: { id: configVersionId, configId, config: { projectId } },
        select: { id: true },
      }));
    if (!from) throw new NotFoundException('This config has no such version.');
    const over = reasonOverLimit(
      await this.limits.read(),
      'tokensPerTrial',
      change.settings.tokenBudget,
    );
    if (over) throw new BadRequestException(over);
    const saved = await this.database.$transaction(async (tx) => {
      refuseInvalid(await checkConfig(tx, change));
      return saveConfigChanges(tx, [change], caller.id);
    });
    return this.read(projectId, saved.get(configVersionId) ?? configVersionId);
  }

  @Get('configs/:configId')
  @Needs('config.view', projectInAddress)
  async latest(
    @Param('projectId') projectId: string,
    @Param('configId') configId: string,
  ): Promise<ConfigVersionAnswer> {
    const [version] = isId(configId)
      ? await readConfigVersions(this.database, { configId, config: { projectId } })
      : [];
    if (!version) throw new NotFoundException('This project has no such config.');
    return version;
  }

  @Get('config-differences')
  @Needs('config.view', projectInAddress)
  async compare(
    @Param('projectId') projectId: string,
    @Query('from') from: unknown,
    @Query('to') to: unknown,
  ) {
    if (!isId(from) || !isId(to)) throw new BadRequestException('Choose two config versions.');
    const [one, other] = await Promise.all([this.read(projectId, from), this.read(projectId, to)]);
    return compareConfigs(one, other, [
      ...(await this.adapters.forcedSettings(this.database, other.harness, one.settings)),
      ...(await this.adapters.forcedSettings(this.database, one.harness, other.settings)),
    ]);
  }

  @Get('config-versions')
  @Needs('config.view', projectInAddress)
  async listVersions(@Param('projectId') projectId: string): Promise<ConfigVersionAnswer[]> {
    return readConfigVersions(this.database, { config: { projectId } });
  }

  @Get('config-versions/:versionId')
  @Needs('config.view', projectInAddress)
  async read(
    @Param('projectId') projectId: string,
    @Param('versionId') id: string,
  ): Promise<ConfigVersionAnswer> {
    const [version] = isId(id)
      ? await readConfigVersions(this.database, { id, config: { projectId } })
      : [];
    if (!version) throw new NotFoundException('This project has no such config version.');
    return version;
  }
}
