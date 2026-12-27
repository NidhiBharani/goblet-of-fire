import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { createTask, taskContentSchema } from '../tasks/task-content.js';
import { readFirstHarness } from './harness-folder.js';

const totalStated = { type: 'final_answer_matches', name: 'Total stated', pattern: '42' };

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
    ...readHarnessTasks(readFirstHarness(harnessesFolder).testTasks),
  ];
  const stored = await database.task.findMany({ where: { projectId }, select: { name: true } });
  const names = new Set(stored.map(({ name }) => name));
  const agent = { projectId, name: 'Platform tester' };
  const { id: agentId } = await database.agent.upsert({
    where: { projectId_name: agent },
    create: { ...agent, createdById: adminId },
    update: {},
  });
  for (const { name, content } of tasks.filter((task) => !names.has(task.name))) {
    await createTask(database, {
      projectId,
      agentId,
      tags: { focus: 'Platform tests', measures: 'control' },
      createdById: adminId,
      name,
      note: 'Made by setup for tests',
      content,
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
