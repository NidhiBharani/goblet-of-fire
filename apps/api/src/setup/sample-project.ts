import { addStarters } from '../profiles/starters.js';
import { createConfig } from '../configs/create-config.js';
import type { ModelEntry, Prisma } from '../generated/prisma/client.js';
import { createTask } from '../tasks/task-content.js';
import { readFirstHarness } from './harness-folder.js';

/** The default model on the Settings sheet, by its name on the proxy link. */
const MODEL = 'deepseek-v4-pro';

/** Makes the sample project on the first start, and only finds it on every later one. */
export async function prepareSampleProject(
  database: Prisma.TransactionClient,
  adminId: string,
  harnessesFolder: string,
  singleTask = true,
): Promise<{ id: string }> {
  // Nothing makes a config before setup does, so the first one is the sample project's.
  const first = await database.config.findFirst({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (first) {
    const previous = await database.project.findMany({
      where: { demo: false, profiles: { none: {} } },
    });
    for (const project of previous) await addStarters(database, project.id, adminId);
    return { id: first.projectId };
  }
  return createProjectToRun(database, 'Sample project', adminId, harnessesFolder, singleTask);
}

/** The single-task fixture keeps earlier tests independent of the sample catalogue. */
export async function createProjectToRun(
  database: Prisma.TransactionClient,
  name: string,
  adminId: string,
  harnessesFolder: string,
  singleTask = true,
): Promise<{ id: string }> {
  const { name: harness, version } = readFirstHarness(harnessesFolder).manifest;
  const harnessBuild = await database.harnessBuild.findUniqueOrThrow({
    where: { name_version: { name: harness, version } },
  });
  const modelEntry = await modelEntryNamed(database, MODEL);

  const project = await database.project.create({ data: { name, createdById: adminId } });
  await addStarters(database, project.id, adminId);
  const bySetup = { projectId: project.id, createdById: adminId, note: 'Made by setup' };
  await createConfig(database, {
    ...bySetup,
    name: 'House config',
    harnessBuild,
    modelEntry,
    // The defaults on the Settings sheet.
    settings: {
      temperature: null,
      memoryMode: 'on',
      thinkingEffort: null,
      maxOutputTokens: null,
      stepBudget: 30,
      tokenBudget: 200_000,
    },
  });
  if (!singleTask) return project;
  const agent = await database.agent.findFirstOrThrow({
    where: { projectId: project.id, name: 'File analyst' },
  });
  // The canned model's default script answers it: "The total is 42."
  await createTask(database, {
    ...bySetup,
    agentId: agent.id,
    tags: { focus: 'File analysis', measures: 'control' },
    name: 'Order total',
    content: {
      question:
        'orders.csv lists the orders of one day. Reply with the total of its amount column.',
      startingFiles: [{ path: 'orders.csv', content: 'order,amount\n2201,12\n2202,9\n2203,21\n' }],
      checks: [{ type: 'final_answer_matches', name: 'Total stated', pattern: String.raw`\b42\b` }],
    },
  });
  return project;
}

/** Finds the entry of a model by its name on the proxy link, or makes it. */
export async function modelEntryNamed(
  database: Prisma.TransactionClient,
  name: string,
): Promise<ModelEntry> {
  return (
    (await database.modelEntry.findFirst({ where: { name } })) ??
    (await database.modelEntry.create({ data: { name, state: 'approved' } }))
  );
}
