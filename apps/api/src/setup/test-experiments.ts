import { createHarnessConfig, createModelConfig } from '../configs/components.js';
import { prepareModels, lockedModel } from '../models/versions.js';
import { configSettingsSchema } from '../configs/config.schema.js';
import { createConfig } from '../configs/create-config.js';
import type { Prisma } from '../generated/prisma/client.js';
import { modelEntryNamed } from './sample-project.js';
import { createMissingTasks, totalStated, type TestTask } from './test-tasks.js';

/** The canned model's scripts `first-model-only` and `second-model-only` name it too. */
const SECOND_MODEL = 'qwen4-max';

/**
 * What tests of experiments run: a config for each pair of two models and two harness builds, and
 * two groups of 12 tasks. The canned model answers by the model asked for, so the results of
 * every trial are known before it runs. The seeded config is on the first model.
 *
 * | Tasks             | Measures          | First model | Second model |
 * | ----------------- | ----------------- | ----------- | ------------ |
 * | Recall 01 to 10   | memory            | fails       | passes       |
 * | Recall 11 and 12  | memory            | passes      | passes       |
 * | Report 01 to 10   | skill, control    | passes      | passes       |
 * | Report 11         | control           | passes      | fails        |
 * | Report 12         | control           | fails       | fails        |
 * | All 24            |                   | 13 pass     | 22 pass      |
 *
 * The build changes no result: both are the same harness. Setup calls this only when TEST_TASKS is 1.
 */
export async function prepareTestExperiments(
  database: Prisma.TransactionClient,
  projectId: string,
  adminId: string,
): Promise<void> {
  await createMissingTasks(database, { projectId, adminId }, [...recallTasks, ...reportTasks]);
  await createMissingConfigs(database, projectId, adminId);
}

const recallTasks = [
  ...Array.from({ length: 10 }, (_, index) =>
    recall(index + 1, 'second model only', 'second-model-only'),
  ),
  recall(11, 'both models', 'default'),
  recall(12, 'both models', 'default'),
];

const reportTasks = [
  ...Array.from({ length: 10 }, (_, index) => report(index + 1, 'both models', 'default')),
  report(11, 'first model only', 'first-model-only'),
  report(12, 'neither model', 'wrong-answer'),
];

function recall(number: number, passesOn: string, script: string): TestTask {
  const id = String(number).padStart(2, '0');
  return {
    name: `Recall ${id}, ${passesOn}`,
    tags: { focus: 'Customer memory', measures: 'memory' },
    content: {
      question: `Customer ${id} ordered 12, 9 and 21 items. Reply with the total. [canned-model: ${script}]`,
      checks: [totalStated],
    },
  };
}

function report(number: number, passesOn: string, script: string): TestTask {
  const id = String(number).padStart(2, '0');
  return {
    name: `Report ${id}, ${passesOn}`,
    tags: { focus: 'Code reports', measures: number <= 4 ? 'skill' : 'control' },
    content: {
      question: `Module ${id} has files of 12, 9 and 21 lines. Reply with the total. [canned-model: ${script}]`,
      checks: [totalStated],
    },
  };
}

/** Each differs from the seeded config only in what its name says. */
async function createMissingConfigs(
  database: Prisma.TransactionClient,
  projectId: string,
  adminId: string,
): Promise<void> {
  const {
    harnessBuild: firstBuild,
    modelEntry: firstModel,
    settings,
  } = await database.configVersion.findFirstOrThrow({
    where: { config: { projectId } },
    include: { harnessBuild: true, modelEntry: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const secondModel = await modelEntryNamed(database, SECOND_MODEL);
  // Use a real installed release with its own image, kit result and capability map.
  const secondBuild = await database.harnessBuild.findFirstOrThrow({
    where: { name: firstBuild.name, id: { not: firstBuild.id }, status: { installed: true } },
    orderBy: { version: 'asc' },
  });

  const configs = [
    { name: 'Second model', harnessBuild: firstBuild, modelEntry: secondModel },
    { name: 'Second build', harnessBuild: secondBuild, modelEntry: firstModel },
    { name: 'Second model and build', harnessBuild: secondBuild, modelEntry: secondModel },
  ];
  const stored = await database.config.findMany({ where: { projectId }, select: { name: true } });
  const names = new Set(stored.map(({ name }) => name));
  if (!names.has('Second model')) {
    await prepareModels(database);
    const { currentVersion } = await lockedModel(database, secondModel.id);
    const reason = 'Made by setup for tests';
    await createModelConfig(database, projectId, adminId, {
      name: 'Second model',
      reason,
      modelEntryVersionId: currentVersion.id,
    });
    await createHarnessConfig(database, projectId, adminId, {
      name: 'Second build',
      reason,
      harnessBuildId: secondBuild.id,
      settings: { memoryMode: 'on' },
    });
  }
  for (const config of configs.filter(({ name }) => !names.has(name))) {
    await createConfig(database, {
      ...config,
      projectId,
      createdById: adminId,
      note: 'Made by setup for tests',
      settings: configSettingsSchema.parse(settings),
    });
  }
}
