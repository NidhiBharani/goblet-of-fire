import { expect, type Page } from '@playwright/test';
/** An entry of the API's lists of configs and of tasks, as far as it is read here. */
interface Named {
  versionId: string;
  name: string;
}

function isNamedList(answer: unknown): answer is Named[] {
  return (
    Array.isArray(answer) && answer.every((one: object) => 'versionId' in one && 'name' in one)
  );
}

function hasId(answer: unknown): answer is { id: string } {
  return typeof answer === 'object' && answer !== null && 'id' in answer;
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
  const call = async (method: string, path: string, data?: object): Promise<unknown> => {
    const answer = await page.request.fetch(`/api${project}/${path}`, {
      method,
      ...(data ? { data } : {}),
    });
    expect(answer.ok(), await answer.text()).toBe(true);
    return answer.json();
  };
  const find = async (kind: string, names: string[]): Promise<Named[]> => {
    const all = await call('GET', kind);
    if (!isNamedList(all)) throw new Error(`The API answered no list of ${kind}`);
    const found = all.filter((one) => names.includes(one.name));
    expect(found).toHaveLength(names.length);
    return found.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
  };

  const buildOnly = comparedName === 'Second build';
  const withBuild = buildOnly || secondBuild || compareSecondBuild;
  const models = await find(
    'model-configs',
    compareHarnesses || buildOnly ? ['House model'] : ['House model', 'Second model'],
  );
  const harnesses = await find('harness-configs', [
    scripts ? 'Script tools' : 'House harness',
    ...(compareHarnesses ? ['Focused business', 'File analysis'] : []),
    ...(withBuild ? ['Second build'] : []),
  ]);
  function named(versions: Named[], name: string) {
    const version = versions.find((v) => v.name === name);
    if (!version) throw new Error('Missing ' + name);
    return version;
  }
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
    if (!('modelEntryId' in house) || typeof house.modelEntryId !== 'string')
      throw new Error('Missing baseline model');
    prices[house.modelEntryId] = baselinePrice;
  }
  const made = await call('POST', 'experiments', { name });
  if (!hasId(made)) throw new Error('The API made no experiment');
  const { id } = made;
  const created = await call('GET', 'experiments/' + id);
  if (
    !created ||
    typeof created !== 'object' ||
    !('taskSetVersion' in created) ||
    !hasId(created.taskSetVersion)
  )
    throw new Error('Expected a published task set version');
  const taskSetVersionId = created.taskSetVersion.id;
  const tasks = await find('task-versions?taskSetVersionId=' + taskSetVersionId, [
    ...main,
    ...other,
  ]);
  const matrixPath = 'experiments/' + id + '/matrix';
  const preview = cells(await call('POST', matrixPath + '/preview', choices));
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
  const applied = cells(
    await call('POST', matrixPath, {
      ...choices,
      selected: included.map((c) => c.key),
      baseline: baseline.key,
      ...(compareSecondBuild &&
        reference &&
        changedBuild && { pairs: [{ reference: reference.key, compared: changedBuild.key }] }),
    }),
  );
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
  await call('PUT', `experiments/${id}`, {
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
  if (!draft) await call('POST', `experiments/${id}/start`, {});
  return {
    address: `${project}/experiments/${id}`,
    baselineId,
    comparedId,
    comparedPair: { modelConfigVersionId, harnessConfigVersionId },
  };
}

interface Cell {
  key: string;
  configVersionId: string | null;
  equivalentTo: string | null;
  selection: { modelConfigVersionId: string; harnessConfigVersionId: string };
}

function cells(answer: unknown) {
  if (
    !answer ||
    typeof answer !== 'object' ||
    !('matrix' in answer) ||
    !answer.matrix ||
    typeof answer.matrix !== 'object' ||
    !('cells' in answer.matrix) ||
    !Array.isArray(answer.matrix.cells)
  )
    throw Error('Missing matrix');
  const list: unknown[] = answer.matrix.cells;
  if (
    !list.every(
      (c): c is Cell =>
        !!c &&
        typeof c === 'object' &&
        'key' in c &&
        typeof c.key === 'string' &&
        'configVersionId' in c &&
        (typeof c.configVersionId === 'string' || c.configVersionId === null) &&
        'equivalentTo' in c &&
        (typeof c.equivalentTo === 'string' || c.equivalentTo === null) &&
        'selection' in c &&
        !!c.selection &&
        typeof c.selection === 'object' &&
        'modelConfigVersionId' in c.selection &&
        typeof c.selection.modelConfigVersionId === 'string' &&
        'harnessConfigVersionId' in c.selection &&
        typeof c.selection.harnessConfigVersionId === 'string',
    )
  )
    throw Error('Invalid cell');
  return list;
}
