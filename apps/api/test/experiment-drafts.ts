import { z } from 'zod';
import { type ExperimentAnswer, experimentSchema } from '../src/experiments/experiment.schema.js';
import type { Plan } from '../src/experiments/plan.js';
import type { Visitor } from './platform.js';

/** What to compare, on what and how often, each thing by its name. */
export interface NamedPlan {
  /** Null for a draft awaiting its matrix. */
  baseline?: string | null;
  compared?: string[];
  comparisons?: [string, string][];
  main: string[];
  other?: string[];
  trialsPerTask?: { main: number; other: number };
  inspection?: Partial<Plan['inspection']>;
  analysis?: Partial<Plan['analysis']>;
  /** What differs from the platform's defaults, and from a cap that no test here reaches. */
  execution?: Partial<Plan['execution']>;
}

const configs = z.array(z.object({ versionId: z.string(), name: z.string() }));
const tasks = z.array(
  z.object({
    versionId: z.string(),
    name: z.string(),
  }),
);

/** The plan as the API takes it, ready to start. */
async function planOf(
  visitor: Visitor,
  projectId: string,
  {
    baseline = 'House config',
    compared = ['Second model'],
    comparisons,
    main,
    other = [],
    trialsPerTask = { main: 1, other: 1 },
    inspection = {},
    analysis = {},
  }: NamedPlan,
  set: string | null,
) {
  const read = async (kind: string) =>
    (await visitor.call('GET', `/api/projects/${projectId}/${kind}`)).body;
  const [allConfigs, allTasks] = [
    baseline === null ? [] : configs.parse(await read('configs')),
    tasks.parse(await read(set ? 'task-versions?taskSetVersionId=' + set : 'tasks')),
  ];
  const config = (name: string) => named(allConfigs, name).versionId;
  const used = [...main, ...other].map((name) => named(allTasks, name));
  return {
    baselineId: baseline === null ? null : config(baseline),
    compared: compared.map((name) => ({ configVersionId: config(name), label: name })),
    comparisons: comparisons?.map(([reference, other]) => ({
      referenceId: config(reference),
      configVersionId: config(other),
    })),
    hypothesis: 'The second passes more often.',
    taskSetVersionId: set,
    tasks: used.map(({ versionId, name }) => ({
      taskVersionId: versionId,
      main: main.includes(name),
    })),
    trialsPerTask,
    inspection,
    analysis,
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
  const { execution, taskSetVersionId } = (await readExperiment(visitor, address)).plan;
  const saved = await visitor.call('PUT', address, {
    name,
    plan: {
      ...(await planOf(visitor, projectId, plan, taskSetVersionId)),
      execution: {
        ...execution,
        spendingCap: { unit: 'tokens', amount: 1_000_000 },
        ...plan.execution,
      },
    },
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
