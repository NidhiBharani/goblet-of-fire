import { isDeepStrictEqual } from 'node:util';
import type { Draft } from './experiment.schema.js';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { Caller } from '../access/caller.js';
import { configSelectionSchema } from '../configs/config.schema.js';
import { materializeConfig, resolveConfig } from '../configs/resolve-config.js';
import { contentHash } from '../content-hash.js';
import { toJson } from '../database/to-json.js';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import { currentJudge } from '../judge/judge-choice.js';
import { estimatePlan } from './estimate.js';
import {
  matrixDimensionSchema,
  type Matrix,
  type MatrixAnswer,
  type MatrixCell,
  type MatrixRequest,
} from './matrix.schema.js';
import { noSuchExperiment } from './no-such-experiment.js';
import {
  editablePlan,
  plannedComparisons,
  planSchema,
  distinctComparisons,
  type Plan,
  type ComparisonPair,
} from './plan.js';
import { registryPrices } from './registry-prices.js';
import { readTrialAverages } from './trial-averages.js';

type Db = Prisma.TransactionClient;
type Selection = MatrixCell['selection'];

export function requireDraftOwner(
  caller: Caller,
  ownerId: string | undefined,
  permission = 'experiment.run',
) {
  if (!caller.admin && ownerId !== caller.id)
    throw new ForbiddenException({
      permission,
      message: 'Only the owner or an admin can do this.',
    });
}

function combinations(request: MatrixRequest) {
  const { modelConfigVersionIds, harnessConfigVersionIds, settings } = request;
  const dimensions = matrixDimensionSchema.options.filter(
    (name) =>
      name === 'modelConfigVersionId' || name === 'harnessConfigVersionId' || settings?.[name],
  );
  const count = Object.values(settings ?? {}).reduce(
    (n, choices) => n * (choices?.length ?? 1),
    modelConfigVersionIds.length * harnessConfigVersionIds.length,
  );
  if (count > 1000) throw new BadRequestException('Choose at most 1,000 combinations at a time.');
  let selections: Selection[] = modelConfigVersionIds.flatMap((modelConfigVersionId) =>
    harnessConfigVersionIds.map((harnessConfigVersionId) => ({
      modelConfigVersionId,
      harnessConfigVersionId,
      overrides: {},
    })),
  );
  for (const dimension of dimensions) {
    if (dimension === 'modelConfigVersionId' || dimension === 'harnessConfigVersionId') continue;
    const choices = settings?.[dimension];
    if (choices)
      selections = selections.flatMap((selection) =>
        choices.map((value) => ({
          ...selection,
          overrides: { ...selection.overrides, [dimension]: value },
        })),
      );
  }
  return { selections, dimensions };
}

async function inspectCell(db: Db, projectId: string, selection: Selection) {
  const parsed = configSelectionSchema.safeParse(selection);
  if (!parsed.success)
    return { reason: parsed.error.issues.map((i) => i.message).join(' '), resolved: null };
  try {
    const resolved = await resolveConfig(db, projectId, parsed.data);
    return { reason: null, resolved };
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    return { reason: error.message, resolved: null };
  }
}

function* additionalPairs({ request, dimensions, cells }: Matrix): Generator<ComparisonPair> {
  const byKey = new Map(cells.map((c) => [c.key, c.configVersionId]));
  for (const { reference, candidate } of request.pairs ?? []) {
    const referenceId = byKey.get(reference);
    const configVersionId = byKey.get(candidate);
    if (!referenceId || !configVersionId)
      throw new BadRequestException(
        'Choose compatible selected cells for both sides of a comparison.',
      );
    yield { referenceId, configVersionId };
  }
  for (const dimension of new Set(request.compareBy)) {
    if (!dimensions.includes(dimension))
      throw new BadRequestException('Choose comparison dimensions from the matrix.');
    // Each group shares all requested choices except the dimension under comparison.
    const groups = new Map<string, Set<string>>();
    for (const { selection, configVersionId } of cells) {
      if (!configVersionId) continue;
      const { overrides, ...versions } = selection;
      const together = contentHash({ ...versions, ...overrides, [dimension]: undefined });
      const other = groups.get(together) ?? new Set<string>();
      if (other.has(configVersionId)) continue;
      for (const referenceId of other) yield { referenceId, configVersionId };
      other.add(configVersionId);
      groups.set(together, other);
    }
  }
}

/** The whole request is retained, including omitted and incompatible cells. */
async function requireProjectPins(db: Db, projectId: string, request: MatrixRequest) {
  const config = { projectId };
  const models = [...new Set(request.modelConfigVersionIds)];
  const harnesses = [...new Set(request.harnessConfigVersionIds)];
  const skills = [...new Set(request.settings?.skillVersionIds?.flat())];
  const seeds = [...new Set(request.settings?.seedMemoryVersionId?.filter((id) => id !== null))];
  if (
    (await db.modelConfigVersion.count({ where: { id: { in: models }, config } })) !==
      models.length ||
    (await db.harnessConfigVersion.count({ where: { id: { in: harnesses }, config } })) !==
      harnesses.length ||
    (skills.length &&
      (await db.skillVersion.count({ where: { id: { in: skills }, skill: config } })) !==
        skills.length) ||
    (seeds.length &&
      (await db.seedMemoryVersion.count({ where: { id: { in: seeds }, seedMemory: config } })) !==
        seeds.length)
  )
    throw new BadRequestException(
      'Choose only config, skill and seed memory versions from this project.',
    );
}

export async function selectMatrix(
  db: Db,
  projectId: string,
  plan: Plan,
  request: MatrixRequest,
  ownerId?: string,
) {
  const { selections, dimensions } = combinations(request);
  if (ownerId) await requireProjectPins(db, projectId, request);
  const selected = request.selected && new Set(request.selected);
  const cells: MatrixCell[] = [];
  for (const [index, selection] of selections.entries()) {
    const key = contentHash({ selection, index });
    const inspected = await inspectCell(db, projectId, selection);
    if (ownerId && selected?.has(key) && inspected.reason)
      throw new BadRequestException('A selected combination is unavailable. ' + inspected.reason);
    cells.push({
      key,
      selection,
      ...inspected,
      selected: !!inspected.resolved && (!selected || selected.has(key)),
      equivalentTo: null,
      configVersionId: null,
    });
    selected?.delete(key);
  }
  if (selected?.size)
    throw new BadRequestException('Preview the matrix again to select these cells.');
  const included = cells.filter((c) => c.selected);
  const first = request.baseline ? included.find((c) => c.key === request.baseline) : included[0];
  if (!first && (request.baseline || ownerId))
    throw new BadRequestException('Choose a compatible selected cell as the baseline.');
  const matrix: Matrix = { request, dimensions, cells, baseline: first?.key ?? null };
  const canonical = new Map<string, MatrixCell>();
  const versions = [];
  plan.baselineId = null;
  plan.compared = [];
  plan.presets = [];
  plan.matrix = matrix;
  for (const cell of first ? [first, ...included.filter((c) => c !== first)] : []) {
    const { resolved } = cell;
    if (!resolved) continue;
    const other = canonical.get(resolved.contentHash);
    if (other) {
      cell.equivalentTo = other.key;
      cell.configVersionId = other.configVersionId;
      continue;
    }
    canonical.set(resolved.contentHash, cell);
    const versionId = ownerId
      ? (await materializeConfig(db, projectId, ownerId, resolved)).id
      : cell.key;
    cell.configVersionId = versionId;
    versions.push({
      versionId,
      modelEntryId: resolved.modelEntryId,
      modelEntryVersionId: resolved.modelEntryVersionId,
    });
    if (cell === first) plan.baselineId = versionId;
    else
      plan.compared.push({
        configVersionId: versionId,
        label: (String(plan.compared.length + 1) + '. ' + resolved.name)
          .slice(0, 80)
          .toWellFormed(),
      });
  }
  plan.comparisons = [];
  for (const pair of distinctComparisons(plan.baselineId, additionalPairs(matrix))) {
    if (plan.compared.length + plan.comparisons.length >= 10_000)
      throw new BadRequestException(
        'Choose fewer dimensions or cells for at most 10,000 planned comparisons.',
      );
    plan.comparisons.push(pair);
  }
  plan.prices = await registryPrices(
    db,
    plan.prices,
    versions.map((v) => v.modelEntryVersionId),
  );
  return { versions, matrix };
}

export async function buildMatrix(
  db: Db,
  projectId: string,
  id: string,
  request: MatrixRequest,
  limits: LimitsInForce,
  caller: Caller,
  apply: boolean,
): Promise<MatrixAnswer> {
  if (apply) await db.$executeRaw`SELECT 1 FROM "Experiment" WHERE id=${id}::uuid FOR UPDATE`;
  const draft = await db.experiment.findUnique({ where: { id, projectId } });
  if (!draft) throw noSuchExperiment();
  requireDraftOwner(caller, draft.ownerId);
  if (draft.state !== 'draft') throw new ConflictException('Only a draft can change the matrix.');
  const plan = editablePlan(planSchema.parse(draft.plan));
  const { versions, matrix } = await selectMatrix(
    db,
    projectId,
    plan,
    request,
    apply ? caller.id : undefined,
  );
  const tasks = await db.taskVersion.findMany({
    where: { id: { in: plan.tasks.map((t) => t.taskVersionId) } },
    select: { id: true, criteria: true },
  });
  const estimate = estimatePlan(plan, versions, await readTrialAverages(db, projectId, plan), {
    tasks: tasks.map((t) => ({
      versionId: t.id,
      hasRubric: Array.isArray(t.criteria) && t.criteria.length > 0,
    })),
    limits,
    defaultJudgeId: (await currentJudge(db))?.modelEntryId,
  });
  if (apply)
    await db.experiment.update({
      where: { id },
      data: { plan: toJson(planSchema.parse(plan)), variable: null },
    });
  return {
    matrix,
    estimate,
    plannedComparisons: plannedComparisons(plan),
    runs: versions.length,
    trials: estimate.configs.reduce((total, c) => total + c.trials, 0),
  };
}

/** A draft PUT can carry labels and task choices, but never mint or substitute a private run. */
export function retainMatrix(original: Plan, draft: Draft) {
  const { plan, configChanges } = draft;
  const invalid = () =>
    new BadRequestException('Use the experiment matrix to change selected cells or comparisons.');
  if (plan.matrix && !isDeepStrictEqual(plan.matrix, original.matrix)) throw invalid();
  if (!original.matrix) return;
  if (
    configChanges.length ||
    plan.baselineId !== original.baselineId ||
    plan.compared.length !== original.compared.length ||
    plan.compared.some(
      (one, index) => one.configVersionId !== original.compared[index]?.configVersionId,
    ) ||
    (plan.comparisons && !isDeepStrictEqual(plan.comparisons, original.comparisons))
  )
    throw invalid();
  // Large matrices need not make the trip back to the server.
  plan.matrix = original.matrix;
  if (original.comparisons) plan.comparisons = original.comparisons;
}

/** Revalidate the pins with the effective budget. Preserve the original request even on a repeat of a repeat. */
async function recheckCell(db: Db, projectId: string, cell: MatrixCell, limit: number | null) {
  const saved = cell.resolved;
  if (!saved) throw new ConflictException('A selected matrix cell is missing.');
  const tokenBudget = Math.min(saved.settings.tokenBudget, limit ?? Infinity);
  const { resolved, reason } = await inspectCell(db, projectId, {
    ...cell.selection,
    overrides: { ...cell.selection.overrides, tokenBudget },
  });
  if (!resolved) throw new ConflictException(reason);
  if (
    saved.modelEntryVersionId !== resolved.modelEntryVersionId ||
    saved.harnessBuildId !== resolved.harnessBuildId ||
    !isDeepStrictEqual(saved.modelSettings, resolved.modelSettings) ||
    !isDeepStrictEqual({ ...saved.harnessSettings, tokenBudget }, resolved.harnessSettings)
  )
    throw new ConflictException('These settings no longer reproduce the selected config.');
  return resolved;
}

export async function repeatMatrix(
  db: Db,
  projectId: string,
  matrix: Matrix,
  limit: number | null,
) {
  const blockers = new Set<string>();
  const runs = new Set<string>();
  for (const cell of matrix.cells) {
    if (!cell.configVersionId) continue;
    try {
      cell.resolved = await recheckCell(db, projectId, cell, limit);
      if (!cell.equivalentTo) {
        if (runs.has(cell.resolved.contentHash))
          blockers.add(
            'The lower token limit gives two runs the same settings. Choose distinct combinations in a new experiment.',
          );
        runs.add(cell.resolved.contentHash);
      }
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      blockers.add(error.message);
    }
  }
  return [...blockers];
}

/** Make a new private identity for each run, preserving the original selections and aliases. */
export async function copyMatrix(db: Db, projectId: string, ownerId: string, plan: Plan) {
  const copies = new Map<string, string>();
  if (!plan.matrix) return copies;
  for (const cell of plan.matrix.cells) {
    if (!cell.configVersionId || cell.equivalentTo || !cell.resolved) continue;
    const resolved = await recheckCell(db, projectId, cell, null);
    if (resolved.contentHash !== cell.resolved.contentHash)
      throw new ConflictException('These settings no longer reproduce the selected config.');
    const copy = await materializeConfig(db, projectId, ownerId, resolved);
    copies.set(cell.configVersionId, copy.id);
  }
  function copied(id: string) {
    const version = copies.get(id);
    if (!version) throw new ConflictException('A selected matrix cell is missing.');
    return version;
  }
  if (plan.baselineId) plan.baselineId = copied(plan.baselineId);
  for (const other of plan.compared) other.configVersionId = copied(other.configVersionId);
  for (const pair of plan.comparisons ?? []) {
    pair.referenceId = copied(pair.referenceId);
    pair.configVersionId = copied(pair.configVersionId);
  }
  for (const cell of plan.matrix.cells)
    if (cell.configVersionId) cell.configVersionId = copied(cell.configVersionId);
  return copies;
}
