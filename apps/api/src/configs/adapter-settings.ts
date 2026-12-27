import { Injectable } from '@nestjs/common';
import { adapterEntry } from '../capabilities/check-config.js';
import { adapterSchema } from '../capabilities/capabilities.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ConfigSettings } from './config.schema.js';

type Build = { name: string; version: string };

@Injectable()
export class AdapterSettings {
  private async forBuild(database: Prisma.TransactionClient, build: Build) {
    const entry = await adapterEntry(database, build);
    return entry && adapterSchema.parse(entry.entry).settings;
  }

  /** Refusals of the other config's requested memory on this build. */
  async forcedSettings(database: Prisma.TransactionClient, build: Build, settings: ConfigSettings) {
    const memory = (await this.forBuild(database, build))?.['memory_mode'];
    if (
      settings.memoryMode === 'off' ||
      (memory?.support === 'yes' && (!memory.values || memory.values.includes(settings.memoryMode)))
    )
      return [];
    return [
      {
        setting: 'memoryMode',
        reason:
          build.name +
          ' ' +
          build.version +
          ' — ' +
          (memory?.reason ?? 'This build does not support the requested memory mode.'),
      },
    ];
  }

  async profileSupport(database: Prisma.TransactionClient, text: string) {
    const builds = await database.harnessBuild.findMany({
      orderBy: [{ name: 'asc' }, { version: 'asc' }],
    });
    const characters = Array.from(text).length;
    return Promise.all(
      builds.map(async (build) => {
        const settings = await this.forBuild(database, build);
        const memory = settings?.['memory_mode'];
        const maxCharacters = memory?.max_characters ?? null;
        const seedMemory =
          memory?.support === 'yes' && (memory.values?.includes('on_from_seed') ?? true);
        const supported = (part: string) => !settings?.[part] || settings[part].support === 'yes';
        return {
          harnessBuildId: build.id,
          name: build.name,
          version: build.version,
          instructions: supported('instructions'),
          skills: supported('skills'),
          seedMemory,
          maxCharacters,
          overLimit: seedMemory && maxCharacters !== null && characters > maxCharacters,
        };
      }),
    );
  }

  async defaultMemory(
    database: Prisma.TransactionClient,
    build: Build,
    profiles: ConfigSettings['profiles'],
  ) {
    const memory = (await this.forBuild(database, build))?.['memory_mode'];
    if (memory?.support !== 'yes') return 'off';
    const ids =
      profiles.mode === 'named'
        ? [profiles.profileVersionId]
        : profiles.versions.map((v) => v.profileVersionId);
    const seed = await database.behaviourProfileVersion.findFirst({
      where: { id: { in: ids }, seedMemoryVersionId: { not: null } },
      select: { id: true },
    });
    if (seed && memory.values?.includes('on_from_seed')) return 'on_from_seed';
    return !memory.values || memory.values.includes('on') ? 'on' : 'off';
  }
}
