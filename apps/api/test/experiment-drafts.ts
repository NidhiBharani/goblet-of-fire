import { z } from 'zod';
import { type ExperimentAnswer, experimentSchema } from '../src/experiments/experiment.schema.js';
import type { Plan } from '../src/experiments/plan.js';
import { matrixAnswerSchema } from '../src/experiments/matrix.schema.js';
import { testPair, type TestConfig, type Visitor } from './platform.js';

/** What to compare, on what and how often, each thing by its name. */
export interface NamedPlan {
  /** Null for a draft awaiting its matrix. */
  baseline?: TestConfig | null;
  compared?: TestConfig[];
  comparisons?: [TestConfig, TestConfig][];
  main: string[];
  other?: string[];
  trialsPerTask?: { main: number; other: number };
  inspection?: Partial<Plan['inspection']>;
  analysis?: Partial<Plan['analysis']>;
  /** What differs from the platform's defaults, and from a cap that no test here reaches. */
  execution?: Partial<Plan['execution']>;
}

const tasks = z.array(
  z.object({
    versionId: z.string(),
    name: z.string(),
  }),
);

/** Applies the matrix of these configs, and gives the label of each compared version. */
async function applyMatrix(
  visitor: Visitor,
  root: string,
  address: string,
  baseline: TestConfig,
  compared: TestConfig[],
  comparisons: [TestConfig, TestConfig][],
) {
  const names = [...new Set([...compared, baseline])];
  const pairs = await Promise.all(names.map((name) => testPair(visitor, root, name)));
  const request = {
    // The compared configs come first, so that a plan of two keeps their order.
    modelConfigVersionIds: [...new Set(pairs.map((p) => p.modelConfigVersionId))],
    harnessConfigVersionIds: [...new Set(pairs.map((p) => p.harnessConfigVersionId))],
  };
  const matrix = async (path: string, body: object) => {
    const answer = await visitor.call('POST', address + path, body);
    if (answer.status >= 300) throw new Error(`No matrix: ${JSON.stringify(answer.body)}`);
    return matrixAnswerSchema.parse(answer.body).matrix.cells;
  };
  const preview = await matrix('/matrix/preview', request);
  const keys = pairs.map((pair) => {
    const cell = preview.find(
      ({ selection }) =>
        selection.modelConfigVersionId === pair.modelConfigVersionId &&
        selection.harnessConfigVersionId === pair.harnessConfigVersionId,
    );
    if (!cell) throw new Error('The matrix has no such pair');
    return cell.key;
  });
  const key = (name: TestConfig) => keys[names.indexOf(name)];
  const cells = await matrix('/matrix', {
    ...request,
    selected: keys,
    baseline: key(baseline),
    pairs: comparisons.map(([reference, other]) => ({
      reference: key(reference),
      compared: key(other),
    })),
  });
  return new Map(
    names.map((name) => [
      cells.find((c) => c.key === key(name))?.configVersionId,
      typeof name === 'string' ? name : name[1],
    ]),
  );
}

/** Makes a draft that is ready to start, and returns its address. */
export async function makeDraft(
  visitor: Visitor,
  projectId: string,
  plan: NamedPlan,
  name = 'Second model',
): Promise<string> {
  const {
    baseline = 'House config',
    compared = ['Second model'],
    comparisons = [],
    main,
    other = [],
    trialsPerTask = { main: 1, other: 1 },
    inspection = {},
    analysis = {},
  } = plan;
  const root = `/api/projects/${projectId}`;
  const { body } = await visitor.call('POST', root + '/experiments', { name });
  const address = `${root}/experiments/${z.object({ id: z.string() }).parse(body).id}`;
  const labels =
    baseline && (await applyMatrix(visitor, root, address, baseline, compared, comparisons));
  const draft = (await readExperiment(visitor, address)).plan;
  const set = draft.taskSetVersionId;
  const allTasks = tasks.parse(
    (await visitor.call('GET', root + (set ? '/task-versions?taskSetVersionId=' + set : '/tasks')))
      .body,
  );
  const saved = await visitor.call('PUT', address, {
    name,
    plan: {
      baselineId: draft.baselineId,
      compared: draft.compared.map((one) => ({
        ...one,
        label: (labels && labels.get(one.configVersionId)) ?? one.label,
      })),
      hypothesis: 'The second passes more often.',
      taskSetVersionId: set,
      tasks: [...main, ...other].map((name) => ({
        taskVersionId: named(allTasks, name).versionId,
        main: main.includes(name),
      })),
      trialsPerTask,
      inspection,
      analysis,
      execution: {
        ...draft.execution,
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

/** A plan with the place of each config in it, not its version. A copy gets versions of its own. */
export function withoutVersions(plan: Plan): unknown {
  const ids = [plan.baselineId, ...plan.compared.map((c) => c.configVersionId)];
  const text = ids.reduce<string>(
    (text, id, index) => (id ? text.replaceAll(id, 'config ' + String(index)) : text),
    JSON.stringify(plan),
  );
  return JSON.parse(text);
}

function named<T extends { name: string }>(all: T[], name: string): T {
  const found = all.find((one) => one.name === name);
  if (!found) throw new Error(`The project has no "${name}"`);
  return found;
}
