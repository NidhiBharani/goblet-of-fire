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

/** Plans an experiment through the API. The default pair is House config and Second model. */
export async function startExperiment(
  page: Page,
  name: string,
  {
    main,
    other = [],
    draft = false,
    secondBuild = false,
    compareSecondBuild = false,
    compareProfiles = false,
    comparedName,
    tokenCap = 1_000_000,
    scripts = false,
    baselinePrice,
    addresses = [],
    ...settings
  }: {
    main: string[];
    other?: string[];
    draft?: boolean;
    secondBuild?: boolean;
    compareSecondBuild?: boolean;
    compareProfiles?: boolean;
    comparedName?: string;
    tokenCap?: number;
    scripts?: boolean;
    baselinePrice?: { inputUsdPerMillion: number; outputUsdPerMillion: number };
    addresses?: string[];
    trialsPerTask?: object;
    analysis?: object;
    inspection?: object;
  },
): Promise<{ address: string; baselineId: string; comparedId: string }> {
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
    return found;
  };

  if (compareProfiles) {
    const [house] = await find('configs', ['House config']);
    if (!house) throw new Error('Missing House config');
    const version = await call('GET', 'config-versions/' + house.versionId);
    if (
      !version ||
      typeof version !== 'object' ||
      !('settings' in version) ||
      !version.settings ||
      typeof version.settings !== 'object' ||
      !('harnessBuildId' in version) ||
      !('modelEntryId' in version)
    )
      throw new Error('Missing settings');
    for (const profile of await find('profiles', ['Focused business', 'File analysis'])) {
      await call('POST', 'configs', {
        name: profile.name + ' setup',
        reason: 'Compare profiles',
        harnessBuildId: version.harnessBuildId,
        modelEntryId: version.modelEntryId,
        settings: {
          ...version.settings,
          profiles: { mode: 'named', profileVersionId: profile.versionId },
        },
      });
    }
    comparedName = 'Focused business setup';
  }
  const [baselineId = '', comparedId = ''] = [
    ...(await find('configs', [scripts ? 'Script tools' : 'House config'])),
    ...(await find('configs', [comparedName ?? (scripts ? 'Script comparison' : 'Second model')])),
  ].map(({ versionId }) => versionId);
  const compared = [{ configVersionId: comparedId, label: comparedName ?? 'Qwen' }];
  if (compareProfiles) {
    const [file] = await find('configs', ['File analysis setup']);
    if (!file) throw new Error('Missing file config');
    compared.push({ configVersionId: file.versionId, label: file.name });
  }
  if (secondBuild || compareSecondBuild) {
    const [build] = await find('configs', ['Second build']);
    if (!build) throw new Error('Missing build');
    compared.push({ configVersionId: build.versionId, label: 'New build' });
  }
  const prices: Record<string, NonNullable<typeof baselinePrice>> = {};
  if (baselinePrice) {
    const baseline = await call('GET', 'config-versions/' + baselineId);
    if (
      !baseline ||
      typeof baseline !== 'object' ||
      !('modelEntryId' in baseline) ||
      typeof baseline.modelEntryId !== 'string'
    )
      throw new Error('Missing baseline model');
    prices[baseline.modelEntryId] = baselinePrice;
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
  await call('PUT', `experiments/${id}`, {
    name,
    plan: {
      baselineId,
      compared,
      ...(compareSecondBuild && {
        comparisons: [{ referenceId: comparedId, configVersionId: compared[1]?.configVersionId }],
      }),
      hypothesis: compareProfiles
        ? 'The profile changes the pass rate.'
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
  if (!draft) await call('POST', `experiments/${id}/start`, {});
  return { address: `${project}/experiments/${id}`, baselineId, comparedId };
}
