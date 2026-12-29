import { addStarters } from '../profiles/starters.js';
import { createModelConfig, createHarnessConfig } from '../configs/components.js';
import { prepareModels, lockedModel } from '../models/versions.js';
import { createConfig } from '../configs/create-config.js';
import type { ModelEntry, Prisma } from '../generated/prisma/client.js';
import { createTask } from '../tasks/task-content.js';
import { readFirstHarness } from './harness-folder.js';

/** The default model on the Settings sheet, by its name on the proxy link. */
const MODEL = 'gpt-6-luna';
export const COMPARISON_MODEL = 'mistral-5-nano';

/** Makes the sample project on the first start, and only finds it on every later one. */
export async function prepareSampleProject(
  database: Prisma.TransactionClient,
  adminId: string,
  harnessesFolder: string,
  singleTask = true,
): Promise<{ id: string }> {
  // The sample predates all user-created projects and may have been renamed.
  const first = await database.project.findFirst({
    where: { demo: false },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (first) return first;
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
  await prepareModels(database);
  const reason = 'Made by setup';
  const { currentVersion } = await lockedModel(database, modelEntry.id);
  await createModelConfig(database, project.id, adminId, {
    name: 'House model',
    reason,
    modelEntryVersionId: currentVersion.id,
  });
  await createHarnessConfig(database, project.id, adminId, {
    name: 'House harness',
    reason,
    harnessBuildId: harnessBuild.id,
    settings: { memoryMode: 'on' },
  });
  await addStarters(database, project.id, adminId);
  if (!singleTask) {
    const comparison = await modelEntryNamed(database, COMPARISON_MODEL);
    await prepareModels(database);
    const version = await lockedModel(database, comparison.id);
    await createModelConfig(database, project.id, adminId, {
      name: 'Mistral 5 Nano',
      reason,
      modelEntryVersionId: version.currentVersion.id,
    });
    return project;
  }
  // Combined fixtures exist only for older HTTP and runner tests.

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
  // The canned model's default script answers it: "The total is 42."
  await createTask(database, {
    ...bySetup,
    tags: { focus: 'File analysis', measures: 'control' },
    name: 'Order total',
    content: {
      startingFiles: [{ path: 'orders.csv', content: 'order,amount\n2201,12\n2202,9\n2203,21\n' }],
      steps: [
        {
          prompt:
            'orders.csv lists the orders of one day. Reply with the total of its amount column.',
          checks: [
            { type: 'final_answer_matches', name: 'Total stated', pattern: String.raw`\b42\b` },
          ],
          answer: { finalAnswer: 'The total is 42.' },
        },
      ],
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
