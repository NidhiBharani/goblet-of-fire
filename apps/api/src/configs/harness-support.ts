import { adapterEntry } from '../capabilities/check-config.js';
import { adapterSchema } from '../capabilities/capabilities.schema.js';
import type { Prisma } from '../generated/prisma/client.js';

/** What each installed build can load, and whether this seed memory is too long for it. */
export async function harnessSupport(database: Prisma.TransactionClient, seedMemory: string) {
  const builds = await database.harnessBuild.findMany({
    orderBy: [{ name: 'asc' }, { version: 'asc' }],
  });
  const characters = Array.from(seedMemory).length;
  return Promise.all(
    builds.map(async (build) => {
      const entry = await adapterEntry(database, build);
      const settings = entry && adapterSchema.parse(entry.entry).settings;
      const memory = settings?.['memory_mode'];
      const maxCharacters = memory?.max_characters ?? null;
      const loadsSeed =
        memory?.support === 'yes' && (memory.values?.includes('on_from_seed') ?? true);
      return {
        harnessBuildId: build.id,
        name: build.name,
        version: build.version,
        // Instructions are part of the adapter contract unless explicitly refused.
        instructions:
          !!settings && (!settings.instructions || settings.instructions.support === 'yes'),
        skills: settings?.skills?.support === 'yes',
        seedMemory: loadsSeed,
        maxCharacters,
        overLimit: loadsSeed && maxCharacters !== null && characters > maxCharacters,
      };
    }),
  );
}
