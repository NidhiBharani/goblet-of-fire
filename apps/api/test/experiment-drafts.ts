import type { SpendingCap } from '../src/experiments/plan.js';
import { z } from 'zod';
import { type ExperimentAnswer, experimentSchema } from '../src/experiments/experiment.schema.js';
import type { Visitor } from './platform.js';

/** What to compare, on what and how often, each thing by its name. */
export interface NamedPlan {
  baseline?: string;
  compared?: string[];
  main: string[];
  other?: string[];
  trialsPerTask?: { main: number; other: number };
  /** The platform's default when it is left out. */
  concurrentTrials?: number;
  spendingCap?: SpendingCap;
}

const configs = z.array(z.object({ versionId: z.string(), name: z.string() }));
const tasks = z.array(
  z.object({
    versionId: z.string(),
    name: z.string(),
    agent: z.object({ id: z.string() }),
  }),
);

/** The plan as the API takes it, ready to start. */
async function planOf(
  visitor: Visitor,
  projectId: string,
  {
    baseline = 'House config',
    compared = ['Second model'],
    main,
    other = [],
    trialsPerTask = { main: 1, other: 1 },
    concurrentTrials,
    spendingCap = { unit: 'tokens', amount: 1_000_000 },
  }: NamedPlan,
) {
  const read = async (kind: string) =>
    (await visitor.call('GET', `/api/projects/${projectId}/${kind}`)).body;
  const [allConfigs, allTasks] = [
    configs.parse(await read('configs')),
    tasks.parse(await read('tasks')),
  ];
  const config = (name: string) => named(allConfigs, name).versionId;
  const used = [...main, ...other].map((name) => named(allTasks, name));
  return {
    baselineId: config(baseline),
    compared: compared.map((name) => ({ configVersionId: config(name), label: name })),
    hypothesis: 'The second passes more often.',
    agentIds: [...new Set(used.map(({ agent }) => agent.id))],
    tasks: used.map(({ versionId, name }) => ({
      taskVersionId: versionId,
      main: main.includes(name),
    })),
    trialsPerTask,
    execution: { concurrentTrials, spendingCap },
  };
}

/** Makes a draft that is ready to start, and returns its address. */
export async function makeDraft(
  visitor: Visitor,
  projectId: string,
  plan: NamedPlan,
  name = 'Second model',
): Promise<string> {
  const experiments = `/api/projects/${projectId}/experiments`;
  const { body } = await visitor.call('POST', experiments, { name });
  const address = `${experiments}/${z.object({ id: z.string() }).parse(body).id}`;
  const saved = await visitor.call('PUT', address, {
    name,
    plan: await planOf(visitor, projectId, plan),
  });
  if (saved.status !== 200) throw new Error(`Not saved: ${JSON.stringify(saved.body)}`);
  return address;
}

export async function readExperiment(visitor: Visitor, address: string): Promise<ExperimentAnswer> {
  return experimentSchema.parse((await visitor.call('GET', address)).body);
}

function named<T extends { name: string }>(all: T[], name: string): T {
  const found = all.find((one) => one.name === name);
  if (!found) throw new Error(`The project has no "${name}"`);
  return found;
}
