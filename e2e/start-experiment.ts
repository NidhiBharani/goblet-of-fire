import { type Page } from '@playwright/test';
import { z } from 'zod';
import { answer, named, withId } from './answers.js';

const version = z.object({ versionId: z.string(), name: z.string() });
const cell = z.object({
  key: z.string(),
  configVersionId: z.string().nullable(),
  equivalentTo: z.string().nullable(),
  selection: z.object({ modelConfigVersionId: z.string(), harnessConfigVersionId: z.string() }),
});
const withMatrix = z.object({ matrix: z.object({ cells: z.array(cell) }) });

/** The first recall tasks of the set. Only the second model passes ten, and both pass the last two. */
export function recallTasks(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) =>
      `Recall ${String(index + 1).padStart(2, '0')}, ${index < 10 ? 'second model only' : 'both models'}`,
  );
}

/** Plans an experiment through the API. The default matrix changes only the model. */
export async function startExperiment(
  page: Page,
  name: string,
  {
    main,
    other = [],
    draft = false,
    secondBuild = false,
    compareSecondBuild = false,
    compareHarnesses = false,
    comparedName,
    tokenCap = 1_000_000,
    scripts = false,
    baselinePrice,
    stepBudgets,
    addresses = [],
    ...settings
  }: {
    main: string[];
    other?: string[];
    draft?: boolean;
    secondBuild?: boolean;
    compareSecondBuild?: boolean;
    compareHarnesses?: boolean;
    comparedName?: string;
    tokenCap?: number;
    scripts?: boolean;
    stepBudgets?: number[];
    baselinePrice?: { inputUsdPerMillion: number; outputUsdPerMillion: number };
    addresses?: string[];
    trialsPerTask?: object;
    analysis?: object;
    inspection?: object;
  },
) {
  const project = /\/projects\/[^/]+/.exec(page.url())?.[0] ?? '';
  const call = async <T>(method: string, path: string, schema: z.ZodType<T>, data?: object) =>
    answer(
      await page.request.fetch(`/api${project}/${path}`, { method, ...(data ? { data } : {}) }),
      schema,
    );
  /** The entries with these names, in this order. */
  const find = async <T extends { name: string }>(
    path: string,
    entry: z.ZodType<T>,
    names: string[],
  ) => {
    const entries = await call('GET', path, z.array(entry));
    return names.map((name) => named(entries, name));
  };

  const buildOnly = comparedName === 'Second build';
  const withBuild = buildOnly || secondBuild || compareSecondBuild;
  const models = await find(
    'model-configs',
    version.extend({ modelEntryId: z.string() }),
    compareHarnesses || buildOnly ? ['House model'] : ['House model', 'Second model'],
  );
  const harnesses = await find('harness-configs', version, [
    scripts ? 'Script tools' : 'House harness',
    ...(compareHarnesses ? ['Focused business', 'File analysis'] : []),
    ...(withBuild ? ['Second build'] : []),
  ]);
  const house = named(models, 'House model');
  const second = models.find((v) => v.name === 'Second model');
  const harness = named(harnesses, scripts ? 'Script tools' : 'House harness');
  const choices = {
    // Keep the first compared run ahead of any extra build comparison.
    modelConfigVersionIds: second ? [second.versionId, house.versionId] : [house.versionId],
    harnessConfigVersionIds: [
      harness.versionId,
      ...harnesses.filter((v) => v !== harness).map((v) => v.versionId),
    ],
    ...(stepBudgets && { settings: { stepBudget: stepBudgets } }),
  };
  const prices: Record<string, NonNullable<typeof baselinePrice>> = {};
  if (baselinePrice) {
    prices[house.modelEntryId] = baselinePrice;
  }
  const { id } = await call('POST', 'experiments', withId, { name });
  const { taskSetVersion } = await call(
    'GET',
    'experiments/' + id,
    z.object({ taskSetVersion: withId }),
  );
  const taskSetVersionId = taskSetVersion.id;
  const tasks = await find('task-versions?taskSetVersionId=' + taskSetVersionId, version, [
    ...main,
    ...other,
  ]);
  const matrixPath = 'experiments/' + id + '/matrix';
  const preview = (await call('POST', matrixPath + '/preview', withMatrix, choices)).matrix.cells;
  const included = preview.filter(
    (c) =>
      c.selection.modelConfigVersionId === house.versionId ||
      c.selection.harnessConfigVersionId === harness.versionId,
  );
  const baseline = included.find(
    (c) =>
      c.selection.modelConfigVersionId === house.versionId &&
      c.selection.harnessConfigVersionId === harness.versionId,
  );
  const reference = included.find((c) => c.selection.modelConfigVersionId === second?.versionId);
  const changedBuild = included.find(
    (c) => c.selection.harnessConfigVersionId !== harness.versionId,
  );
  if (!baseline) throw Error('Missing baseline');
  const { matrix } = await call('POST', matrixPath, withMatrix, {
    ...choices,
    selected: included.map((c) => c.key),
    baseline: baseline.key,
    ...(compareSecondBuild &&
      reference &&
      changedBuild && { pairs: [{ reference: reference.key, compared: changedBuild.key }] }),
  });
  const applied = matrix.cells;
  const baselineId = applied.find((c) => c.key === baseline.key)?.configVersionId;
  const compared = applied.flatMap(({ selection, configVersionId, equivalentTo }) => {
    if (!configVersionId || configVersionId === baselineId || equivalentTo) return [];
    const changed = harnesses.find((h) => h.versionId === selection.harnessConfigVersionId);
    const label = compareHarnesses
      ? changed?.name
      : (comparedName ?? (changed === harness ? 'Mistral 5 Nano' : 'New build'));
    return [{ configVersionId, label }];
  });
  const comparedId = compared[0]?.configVersionId;
  if (!baselineId || !comparedId) throw Error('Missing runs');
  await call('PUT', `experiments/${id}`, z.unknown(), {
    name,
    plan: {
      baselineId,
      compared,
      hypothesis: compareHarnesses
        ? 'The harness changes the pass rate.'
        : 'The second model passes more often.',
      taskSetVersionId,
      tasks: tasks.map(({ versionId, name }) => ({
        taskVersionId: versionId,
        main: main.includes(name),
      })),
      trialsPerTask: { main: 5, other: 5 },
      execution: { addresses, spendingCap: { unit: 'tokens', amount: tokenCap } },
      ...(baselinePrice ? { prices } : {}),
      ...settings,
    },
  });
  const choice = applied.find((c) => c.configVersionId === comparedId)?.selection;
  if (!choice) throw Error('Missing compared selection');
  const { modelConfigVersionId, harnessConfigVersionId } = choice;
  if (!draft) await call('POST', `experiments/${id}/start`, z.unknown(), {});
  return {
    address: `${project}/experiments/${id}`,
    baselineId,
    comparedId,
    comparedPair: { modelConfigVersionId, harnessConfigVersionId },
  };
}
