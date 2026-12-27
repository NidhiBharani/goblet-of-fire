import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { SETTINGS, type Settings } from '../settings.js';
import type { ConfigSettings } from './config.schema.js';

const setting = z.object({
  support: z.string(),
  values: z.array(z.json()).optional(),
  reason: z.string().optional(),
  max_characters: z.number().optional(),
});
const entry = z.object({
  name: z.string(),
  harness_versions: z.array(z.string()),
  settings: z.record(z.string(), setting),
});
type Build = { name: string; version: string };

/** The settings of the adapter entry that covers an installed build. */
@Injectable()
export class AdapterSettings {
  private readonly entries: z.infer<typeof entry>[];
  constructor(@Inject(SETTINGS) { harnessesFolder }: Settings) {
    this.entries = globSync('*/capabilities.json', { cwd: harnessesFolder }).map((file) =>
      entry.parse(JSON.parse(readFileSync(join(harnessesFolder, file), 'utf8'))),
    );
  }

  forBuild(build: Build) {
    const entries = this.entries.filter((e) => e.name === build.name);
    return (entries.find((e) => e.harness_versions.includes(build.version)) ?? entries[0])
      ?.settings;
  }

  /** Refusals of the other config's requested memory on this build. */
  forcedSettings(build: Build, settings: ConfigSettings) {
    const memory = this.forBuild(build)?.['memory_mode'];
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
    return builds.map((build) => {
      const settings = this.forBuild(build);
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
    });
  }

  async defaultMemory(
    database: Prisma.TransactionClient,
    build: Build,
    profiles: ConfigSettings['profiles'],
  ) {
    const memory = this.forBuild(build)?.['memory_mode'];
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
