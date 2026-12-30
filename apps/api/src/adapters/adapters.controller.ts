import {
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { CurrentCaller, usageScope, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { SETTINGS, type Settings } from '../settings.js';
import { readHarnesses } from '../setup/harness-folder.js';
import type { AdapterSummary } from './adapter.schema.js';
import { readHarnessBuilds } from '../configs/config-parts.js';
import type { HarnessBuildSummary } from '../configs/config.schema.js';
import { isId } from '../is-id.js';
import { kitResult } from './builds.js';

@Controller()
export class AdaptersController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  @Get('adapters')
  @Needs('adapter.view')
  async list(@CurrentCaller() caller: Caller): Promise<AdapterSummary[]> {
    const runScope = usageScope(caller, 'experiment.view');
    const builds = await this.database.harnessBuild.findMany({
      include: {
        status: true,
        harnessConfigVersions: {
          where: { config: usageScope(caller, 'config.view') },
          select: {
            config: {
              select: {
                id: true,
                name: true,
                projectId: true,
                project: { select: { name: true } },
              },
            },
            number: true,
            snapshots: {
              where: { runs: { some: runScope } },
              select: {
                runs: { where: runScope, select: { id: true, number: true, experimentId: true } },
              },
            },
          },
          orderBy: [{ configId: 'asc' }, { number: 'desc' }],
        },
      },
    });
    return readHarnesses(this.settings.harnessesFolder).map(({ manifest, capabilities }) => ({
      name: manifest.name,
      label: capabilities.label,
      settings: capabilities,
      builds: [manifest.version, ...(manifest.other_versions ?? [])].flatMap((release) => {
        const build = builds.find(
          ({ name, version }) => name === manifest.name && version === release,
        );
        if (!build) return [];
        return [
          {
            id: build.id,
            version: build.version,
            installed: build.status?.installed ?? false,
            kit: kitResult(build.status),
            usedBy: build.harnessConfigVersions.map(({ config, number, snapshots }) => ({
              configId: config.id,
              projectId: config.projectId,
              projectName: config.project.name,
              name: config.name,
              number,
              runs: snapshots.flatMap((s) => s.runs),
            })),
          },
        ];
      }),
    }));
  }

  /** What a config can be made of. It is the same in every project. */
  @Get('harness-builds')
  @Needs('adapter.view')
  async listBuilds(): Promise<HarnessBuildSummary[]> {
    return readHarnessBuilds(this.database);
  }

  @Post('harness-builds/:id/install')
  @HttpCode(200)
  @Needs('adapter.manage')
  async install(@Param('id') id: string) {
    if (!isId(id)) throw new NotFoundException();
    const build = await this.database.harnessBuild.findUnique({
      where: { id },
      include: { status: true },
    });
    if (!build?.status) throw new NotFoundException();
    const shipped = readHarnesses(this.settings.harnessesFolder).some(
      ({ manifest }) =>
        manifest.name === build.name &&
        [manifest.version, ...(manifest.other_versions ?? [])].includes(build.version),
    );
    if (!shipped) throw new NotFoundException('Add the release to its harness folder and restart.');
    return this.database.harnessBuildStatus.update({
      where: { harnessBuildId: id },
      data: { installed: true },
      select: { installed: true },
    });
  }

  @Post('harness-builds/:id/remove')
  @HttpCode(200)
  @Needs('adapter.manage')
  async remove(@Param('id') id: string) {
    if (!isId(id)) throw new NotFoundException();
    return this.database.$transaction(async (transaction) => {
      // A save that is choosing this build holds a share lock until the version exists.
      await transaction.$executeRaw`SELECT 1 FROM "HarnessBuildStatus" WHERE "harnessBuildId" = ${id}::uuid FOR UPDATE`;
      const status = await transaction.harnessBuildStatus.findUnique({
        where: { harnessBuildId: id },
      });
      if (!status) throw new NotFoundException();
      const saved = await transaction.harnessConfig.findMany({
        where: { versions: { some: { harnessBuildId: id } } },
        select: { name: true },
        orderBy: { name: 'asc' },
      });
      if (saved.length) {
        throw new ConflictException({
          message: 'The build is still used by config versions.',
          configs: saved.map(({ name }) => name),
        });
      }
      return transaction.harnessBuildStatus.update({
        where: { harnessBuildId: id },
        data: { installed: false },
        select: { installed: true },
      });
    });
  }
}
