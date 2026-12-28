import { Injectable } from '@nestjs/common';
import { adapterEntry } from '../capabilities/check-config.js';
import { adapterSchema } from '../capabilities/capabilities.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ConfigSettings } from './config.schema.js';

type Build = { name: string; version: string };

export async function profileCapabilities(database: Prisma.TransactionClient, build: Build) {
  const entry = await adapterEntry(database, build);
  const settings = entry && adapterSchema.parse(entry.entry).settings;
  const memory = settings?.['memory_mode'];
  return {
    // Instructions are part of the adapter contract unless explicitly refused.
    instructions: !!settings && (!settings.instructions || settings.instructions.support === 'yes'),
    skills: settings?.skills?.support === 'yes',
    seedMemory: memory?.support === 'yes' && (memory.values?.includes('on_from_seed') ?? true),
    maxCharacters: memory?.max_characters ?? null,
  };
}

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
        const capabilities = await profileCapabilities(database, build);
        const { seedMemory, maxCharacters } = capabilities;
        return {
          harnessBuildId: build.id,
          name: build.name,
          version: build.version,
          ...capabilities,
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
    const ids = profiles.mode === 'named' ? [profiles.profileVersionId] : [];
    const seed = await database.behaviourProfileVersion.findFirst({
      where: { id: { in: ids }, seedMemoryVersionId: { not: null } },
      select: { id: true },
    });
    if (seed && memory.values?.includes('on_from_seed')) return 'on_from_seed';
    return !memory.values || memory.values.includes('on') ? 'on' : 'off';
  }
}
