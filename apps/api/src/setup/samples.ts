import type { Prisma } from '../generated/prisma/client.js';
import type { Settings } from '../settings.js';
import { folders, shipped } from '../tasks/folders.js';
import { readTaskFolder } from '../tasks/read-folder.js';
import { refuse, snapshot, type Problem } from '../tasks/versions.js';

const keys = ['COD', 'FIL', 'BUS', 'MIX'].flatMap((prefix) =>
  Array.from({ length: 8 }, (_, i) => prefix + '-0' + String(i + 1)),
);

/** The setup lock serialises starts. Only the catalogue keys ship ready to use.
 * Extra folders remain available as private drafts through the import route. */
export async function installSamples(
  db: Prisma.TransactionClient,
  projectId: string,
  adminId: string,
  settings: Settings,
) {
  const existing = await db.task.findMany({ where: { projectId }, select: { key: true } });
  const missing = keys.filter((key) => !existing.some((task) => task.key === key));
  if (!missing.length) return;
  const agents = new Map(
    (await db.agent.findMany({ where: { projectId } })).map((a) => [a.name, a.id]),
  );
  const problems: Problem[] = [];
  const groups = folders(await shipped(settings.tasksFolder), problems);
  const added: string[] = [];
  const note = 'Sample tasks that came with the platform';
  for (const key of missing) {
    const item = await readTaskFolder(
      key,
      groups.get(key) ?? new Map<string, string>(),
      agents,
      settings.gradingUrl,
      problems,
    );
    if (!item || problems.length) refuse(problems);
    const { tags, reviewMode, ...metadata } = item.meta;
    // A sample's mode is its own, not the project's starting mode.
    if (!reviewMode)
      refuse([{ file: key + '/task.yaml', field: 'reviewMode', message: 'Give a review mode.' }]);
    const state = reviewMode === 'none' ? 'not_reviewed' : 'accepted';
    const version = await db.taskVersion.create({
      data: {
        task: {
          create: {
            ...metadata,
            ...tags,
            reviewMode,
            projectId,
            taskSetId: projectId,
            createdById: adminId,
            ownerId: adminId,
          },
        },
        ...snapshot(item.content),
        number: 1,
        note,
        source: 'shipped',
        authorId: adminId,
        state: { create: { state } },
      },
    });
    added.push(version.id);
  }
  const last = await db.taskSetVersion.findFirst({
    where: { setId: projectId },
    orderBy: { number: 'desc' },
  });
  await db.taskSetVersion.create({
    data: {
      setId: projectId,
      number: (last?.number ?? 0) + 1,
      startedFromId: last?.id ?? null,
      note,
      taskVersionIds: [...(last?.taskVersionIds ?? []), ...added],
      incompleteReviewIds: last?.incompleteReviewIds ?? [],
    },
  });
}
