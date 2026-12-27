import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { createTask, taskContentSchema, type NewTaskContent } from '../tasks/task-content.js';
import type { TaskTags } from '../tasks/task.schema.js';
import { readFirstHarness } from './harness-folder.js';

export const totalStated = { type: 'final_answer_matches', name: 'Total stated', pattern: '42' };

/** Cases that any harness reaches, by the canned model's own scripts. */
const forAnyHarness = {
  'Visible reasoning': 'reasoning',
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
 * Tasks for tests of how a trial can end, under an agent of their own. Each is an ordinary task whose question holds the marker
 * that picks a canned-model script (apps/canned-model/README.md). Cases that need a harness's own
 * tools are in that harness's folder. Setup calls this only when TEST_TASKS is 1.
 */
export async function prepareTestTasks(
  database: Prisma.TransactionClient,
  projectId: string,
  adminId: string,
  harnessesFolder: string,
): Promise<void> {
  const tasks = [
    ...Object.entries(forAnyHarness).map(([name, script]) => ({
      name,
      content: {
        question: `Reply with the total of 12, 9 and 21. [canned-model: ${script}]`,
        checks: [totalStated],
      },
    })),
    slowCheck,
    ...readHarnessTasks(readFirstHarness(harnessesFolder).testTasks),
  ];
  const tags: TaskTags = { focus: 'Platform tests', measures: 'control' };
  await createMissingTasks(
    database,
    { projectId, adminId, agent: 'Platform tester' },
    tasks.map((task) => ({ ...task, tags })),
  );
}

export interface TestTask {
  name: string;
  tags: TaskTags;
  content: NewTaskContent;
}

/** Makes the agent and those of its tasks that the project does not have, by name. */
export async function createMissingTasks(
  database: Prisma.TransactionClient,
  { projectId, adminId, agent: name }: { projectId: string; adminId: string; agent: string },
  tasks: TestTask[],
): Promise<void> {
  const stored = await database.task.findMany({ where: { projectId }, select: { name: true } });
  const names = new Set(stored.map(({ name }) => name));
  const { id: agentId } = await database.agent.upsert({
    where: { projectId_name: { projectId, name } },
    create: { projectId, name, createdById: adminId, ownerId: adminId },
    update: {},
  });
  for (const task of tasks.filter(({ name }) => !names.has(name))) {
    await createTask(database, {
      ...task,
      projectId,
      agentId,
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
