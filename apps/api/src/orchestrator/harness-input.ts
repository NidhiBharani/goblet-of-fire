import type { ConfigSettings, HarnessSettings } from '../configs/config.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import { filesSchema } from '../profiles/profile.schema.js';

/** Trials and Chat expand exactly the frozen resource versions, never the library's latest. */
export async function harnessInput(
  db: Prisma.TransactionClient,
  settings: ConfigSettings,
  { instructions, skillVersionIds, seedMemoryVersionId }: HarnessSettings,
) {
  const skillIds = settings.skills === 'off' ? [] : skillVersionIds;
  const versions = skillIds.length
    ? await db.skillVersion.findMany({
        where: { id: { in: skillIds } },
        include: { skill: true },
      })
    : [];
  const seed =
    seedMemoryVersionId && ['on_from_seed', 'shared'].includes(settings.memoryMode)
      ? await db.seedMemoryVersion.findUniqueOrThrow({
          where: { id: seedMemoryVersionId },
          select: { text: true },
        })
      : null;
  return {
    instructions,
    tools: settings.tools,
    memory: {
      on: settings.memoryMode !== 'off',
      files: seed ? [{ path: 'MEMORY.md', content: seed.text }] : [],
    },
    skills: {
      mode: settings.skills,
      profile: skillIds.map((id) => {
        const version = versions.find((v) => v.id === id);
        if (!version) throw new Error('Missing skill version');
        return {
          name: version.skill.name,
          version: version.number,
          files: filesSchema.parse(version.files),
        };
      }),
    },
  };
}
