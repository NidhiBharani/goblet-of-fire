import { createHarnessConfig } from '../configs/components.js';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { createTask, taskContentSchema, type NewTaskContent } from '../tasks/task-content.js';
import type { TaskTags } from '../tasks/task.schema.js';
import { configSettingsSchema } from '../configs/config.schema.js';
import { createConfig } from '../configs/create-config.js';
import { COMPARISON_MODEL, modelEntryNamed } from './sample-project.js';
import { readHarnesses } from './harness-folder.js';

export const totalStated = { type: 'final_answer_matches', name: 'Total stated', pattern: '42' };

/** Cases that any harness reaches, by the canned model's own scripts. */
const forAnyHarness = {
  'Visible reasoning': 'reasoning',
  'Suggestion evidence': 'failure-evidence',
  'Missing evidence': 'failure-no-evidence',
  'Wrong answer': 'wrong-answer',
  Overspend: 'overspend',
  'Model refusal': 'refusal',
  'Context limit': 'context-limit',
  'Provider outage': 'unreachable',
  'Rate limit': 'long-rate-limit',
  'Priced calls': 'priced',
  'Missing price': 'price-missing',
};

/** Its first check cannot run, so its trials end Failed: awaiting diagnosis (ADR-0011). */
const slowCheck = {
  name: 'Slow check',
  content: {
    question: 'Reply with the total of 12, 9 and 21. [canned-model: wrong-answer]',
    checks: [
      // On this answer it tries every way to take each character, which would take days.
      { type: 'final_answer_matches', name: 'Slow', pattern: String.raw`^(?:.|.|.|.|.|.)*\d$` },
      totalStated,
    ],
  },
};

/**
 * Tasks for tests of how a trial can end. Each is an ordinary task whose question holds the marker
 * that picks a canned-model script (apps/canned-model/README.md). Cases that need a harness's own
 * tools are in that harness's folder. Setup calls this only when TEST_TASKS is 1.
 */
export async function prepareTestTasks(
  database: Prisma.TransactionClient,
  projectId: string,
  adminId: string,
  harnessesFolder: string,
): Promise<void> {
  const folders = readHarnesses(harnessesFolder).filter(
    (folder) => readHarnessTasks(folder.testTasks).length > 0,
  );
  for (const {
    manifest: { name, version },
  } of folders) {
    const harnessBuild = await database.harnessBuild.findUniqueOrThrow({
      where: { name_version: { name, version } },
    });
    const sample = await database.configVersion.findFirstOrThrow({
      where: { config: { projectId, name: 'House config' } },
      include: { modelEntry: true },
    });
    for (const [title, modelEntry] of [
      ['Script tools', sample.modelEntry],
      ['Script comparison', await modelEntryNamed(database, COMPARISON_MODEL)],
    ] as const) {
      if (await database.config.findFirst({ where: { projectId, name: title } })) continue;
      if (title === 'Script tools')
        await createHarnessConfig(database, projectId, adminId, {
          name: title,
          harnessBuildId: harnessBuild.id,
          reason: 'For harness scripts',
        });
      await createConfig(database, {
        projectId,
        createdById: adminId,
        name: title,
        note: 'For harness scripts',
        harnessBuild,
        modelEntry,
        settings: { ...configSettingsSchema.parse(sample.settings), memoryMode: 'off' },
      });
    }
  }
  const tasks = [
    ...Object.entries(forAnyHarness).map(([name, script]) => ({
      name,
      content: {
        question: `Reply with the total of 12, 9 and 21. [canned-model: ${script}]`,
        checks: [totalStated],
      },
    })),
    slowCheck,
    ...folders.flatMap((folder) => readHarnessTasks(folder.testTasks)),
  ];
  const tags: TaskTags = { focus: 'Platform tests', measures: 'control' };
  await createMissingTasks(
    database,
    { projectId, adminId },
    tasks.map((task) => ({ ...task, tags })),
  );
}

export interface TestTask {
  name: string;
  tags: TaskTags;
  content: NewTaskContent;
}

/** Add only missing tasks to Project tasks. A copy in another set is independent. */
export async function createMissingTasks(
  database: Prisma.TransactionClient,
  { projectId, adminId }: { projectId: string; adminId: string },
  tasks: TestTask[],
): Promise<void> {
  const stored = await database.task.findMany({
    where: { taskSetId: projectId },
    select: { name: true },
  });
  const names = new Set(stored.map(({ name }) => name));
  for (const task of tasks.filter(({ name }) => !names.has(name))) {
    await createTask(database, {
      ...task,
      projectId,
      createdById: adminId,
      note: 'Made by setup for tests',
    });
  }
}

/** Each is a task's name beside what its version holds. */
function readHarnessTasks(json: unknown) {
  return z
    .array(z.looseObject({ name: z.string().min(1) }))
    .parse(json)
    .map(({ name, ...content }) => ({ name, content: taskContentSchema.parse(content) }));
}
