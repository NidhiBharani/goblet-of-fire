import { versionLabel } from '../reviews/labels.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { TaskVersionSummary } from './task.schema.js';

/** Task versions, each task's together and its newest first. */
export async function readTaskVersions(
  database: Prisma.TransactionClient,
  where: Prisma.TaskVersionWhereInput,
): Promise<TaskVersionSummary[]> {
  const versions = await database.taskVersion.findMany({
    where,
    select: {
      id: true,
      taskId: true,
      state: true,
      criteria: true,
      steps: { select: { criteria: true } },
      source: true,
      number: true,
      networkPolicy: true,
      allowedDomains: true,
      task: {
        select: {
          name: true,
          taskSetId: true,
          reviewMode: true,
          focus: true,
          measures: true,
        },
      },
    },
    orderBy: [{ task: { createdAt: 'asc' } }, { taskId: 'asc' }, { number: 'desc' }],
  });
  return versions.map(
    ({
      id,
      state,
      criteria,
      steps,
      source,
      task: { taskSetId, reviewMode, name, focus, measures },
      ...version
    }) => {
      const rubricCount = [...steps, { criteria }].filter(
        (a) => Array.isArray(a.criteria) && a.criteria.length > 0,
      ).length;
      return {
        ...version,
        taskSetId,
        rubricCount,
        review: versionLabel(source, reviewMode, state),
        versionId: id,
        name,
        tags: { focus, measures },
      };
    },
  );
}
