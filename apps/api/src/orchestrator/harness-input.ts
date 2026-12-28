import type { ConfigSettings, HarnessSettings } from '../configs/config.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import { filesSchema } from '../profiles/profile.schema.js';

/** Trials and Chat expand exactly the frozen resource versions, never the library's latest. */
export async function harnessInput(
  db: Prisma.TransactionClient,
  settings: ConfigSettings,
  inline: HarnessSettings | null | undefined,
  profileVersionId: string | null,
) {
  const source =
    inline ??
    (profileVersionId
      ? await db.behaviourProfileVersion.findUniqueOrThrow({ where: { id: profileVersionId } })
      : null);
  const skillIds = settings.skills === 'off' ? [] : (source?.skillVersionIds ?? []);
  const versions = skillIds.length
    ? await db.skillVersion.findMany({
        where: { id: { in: skillIds } },
        include: { skill: true },
      })
    : [];
  const seed =
    source?.seedMemoryVersionId && ['on_from_seed', 'shared'].includes(settings.memoryMode)
      ? await db.seedMemoryVersion.findUniqueOrThrow({
          where: { id: source.seedMemoryVersionId },
          select: { text: true },
        })
      : null;
  return {
    instructions: source?.instructions ?? '',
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
