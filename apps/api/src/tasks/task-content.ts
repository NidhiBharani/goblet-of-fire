import { isStartingFile, parseCheck, type Check, type StartingFile } from '@goblet/contracts';
import { z } from 'zod';

import type { Prisma } from '../generated/prisma/client.js';
import { snapshot } from './versions.js';
import { limitsSchema, versionContent, networkPolicySchema, type TaskTags } from './task.schema.js';

const startingFilesSchema = z.array(
  z.custom<StartingFile>(isStartingFile, 'Not a valid StartingFile'),
);

/** What a task version holds. Whatever makes one, from a file or in code, is checked by this. */
export const taskContentSchema = z
  .strictObject({
    question: z.string().min(1),
    laterSessions: z.array(z.string().min(1)).default([]),
    startingFiles: startingFilesSchema.default([]),
    checks: z.array(z.unknown()),
    limits: limitsSchema.optional(),
    networkPolicy: networkPolicySchema.default('no_internet'),
    allowedDomains: z.array(z.hostname()).default([]),
  })
  .refine(
    ({ networkPolicy, allowedDomains }) =>
      (networkPolicy === 'limited') === allowedDomains.length > 0,
    'Only a task version limited to some domains lists them, and it must',
  )
  .transform((content) => ({
    ...content,
    checks: readChecks(content.checks),
  }));
export type NewTaskContent = z.input<typeof taskContentSchema>;

interface NewTask {
  projectId: string;
  tags: TaskTags;
  createdById: string;
  name: string;
  /** Why it is made. */
  note: string;
  content: NewTaskContent;
}

/** Makes a task with its first version. */
export async function createTask(
  database: Prisma.TransactionClient,
  { projectId, tags, createdById, name, note, content }: NewTask,
): Promise<void> {
  const { checks, startingFiles, ...rest } = taskContentSchema.parse(content);
  const count = await database.task.count({ where: { taskSetId: projectId } });
  const { versions } = await database.task.create({
    include: { versions: true },
    data: {
      key: 'TASK-' + String(count + 1),
      reviewMode: 'none',
      projectId,
      taskSetId: projectId,
      focus: tags.focus,
      measures: tags.measures,
      createdById,
      ownerId: createdById,
      name,
      versions: {
        create: {
          number: 1,
          note,
          ...snapshot(
            versionContent.parse({
              steps: [rest.question, ...rest.laterSessions].map((prompt, i) => ({
                prompt,
                session: i + 1,
                resetWorkspace: i > 0,
                checks,
              })),
              startingFiles,
              checks,
              limits: rest.limits,
              networkPolicy: rest.networkPolicy,
              allowedDomains: rest.allowedDomains,
            }),
          ),
          authorId: createdById,
          source: 'shipped',
          state: { create: { state: 'not_reviewed' } },
        },
      },
    },
  });
  const last = await database.taskSetVersion.findFirst({
    where: { setId: projectId },
    orderBy: { number: 'desc' },
  });
  await database.taskSetVersion.create({
    data: {
      setId: projectId,
      startedFromId: last?.id ?? null,
      number: (last?.number ?? 0) + 1,
      note,
      taskVersionIds: [...(last?.taskVersionIds ?? []), ...versions.map((v) => v.id)],
      incompleteReviewIds: [],
    },
  });
}

/** Reads the parts of a stored version that the database holds as JSON. */
export function readTaskParts(stored: { startingFiles: unknown; checks: unknown }) {
  return {
    startingFiles: startingFilesSchema.parse(stored.startingFiles),
    checks: readChecks(stored.checks),
  };
}

export function readChecks(stored: unknown): Check[] {
  return z.array(z.unknown()).parse(stored).map(parseCheck);
}
