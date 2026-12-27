import {
  isStartingFile,
  parseGradeRequest,
  type Check,
  type StartingFile,
} from '@goblet/contracts';
import { z } from 'zod';
import { contentHash } from '../content-hash.js';
import type { Prisma } from '../generated/prisma/client.js';
import { networkPolicySchema, type TaskTags } from './task.schema.js';

/** Files and checks have their shapes in the contracts, which are what a trial and a grade use. */
function parseParts(files: unknown, checks: unknown) {
  return parseGradeRequest({ checks, files, final_answer: null });
}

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
    checks: parseParts(content.startingFiles, content.checks).checks,
  }));
export type NewTaskContent = z.input<typeof taskContentSchema>;

interface NewTask {
  projectId: string;
  /** An agent of the same project. */
  agentId: string;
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
  { projectId, agentId, tags, createdById, name, note, content }: NewTask,
): Promise<void> {
  const { checks, startingFiles, ...rest } = taskContentSchema.parse(content);
  await database.task.create({
    data: {
      projectId,
      agentId,
      focus: tags.focus,
      measures: tags.measures,
      createdById,
      name,
      versions: {
        create: {
          number: 1,
          note,
          ...rest,
          startingFiles: startingFiles.map((file) => ({ ...file })),
          checks: checks.map((check) => ({ ...check })),
          contentHash: contentHash({ ...rest, startingFiles, checks }),
        },
      },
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
  return parseParts([], stored).checks;
}
