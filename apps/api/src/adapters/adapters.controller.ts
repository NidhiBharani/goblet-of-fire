import { Controller, Get, Inject } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { SETTINGS, type Settings } from '../settings.js';
import { readHarnesses } from '../setup/harness-folder.js';
import type { AdapterSummary } from './adapter.schema.js';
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
    const projects = caller.roles.map(({ projectId }) => projectId);
    const builds = await this.database.harnessBuild.findMany({
      include: {
        status: true,
        configVersions: {
          where: caller.admin ? {} : { config: { projectId: { in: projects } } },
          select: {
            config: { select: { id: true, name: true, projectId: true } },
            number: true,
            runs: { select: { id: true, number: true, experimentId: true } },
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
            usedBy: build.configVersions.map(({ config, number, runs }) => ({
              configId: config.id,
              projectId: config.projectId,
              name: config.name,
              number,
              runs,
            })),
          },
        ];
      }),
    }));
  }
}
