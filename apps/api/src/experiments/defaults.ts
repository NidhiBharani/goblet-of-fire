import { NotFoundException } from '@nestjs/common';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import { prepareConfig, problem } from './grid.js';
import {
  projectPlanSchema,
  defaultsSchema,
  type ProjectDefaults,
  type ProjectPlan,
} from './options.schema.js';
import { emptyPlan, type Execution, type Plan } from './plan.js';
import { findOverLimits } from './over-limits.js';
import { budget } from './project-budget.js';

export async function storedDefaults(db: Prisma.TransactionClient, projectId: string) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { startingMode: true, experimentDefaults: true },
  });
  if (!project) throw new NotFoundException();
  return {
    reviewMode: project.startingMode,
    defaults: projectPlanSchema.nullable().parse(project.experimentDefaults),
  };
}

async function checkDefaults(
  db: Prisma.TransactionClient,
  projectId: string,
  defaults: ProjectPlan,
  limits: LimitsInForce,
  ownerId?: string,
) {
  const { harnessBuildId, modelEntryId, settings, execution } = defaults;
  const problems: ProjectDefaults['problems'] = findOverLimits(
    { ...emptyPlan, execution },
    [],
    limits,
  ).map((o) => ({ field: o.setting ?? 'execution', reason: o.text }));
  let baselineId: string | null = null;
  if (harnessBuildId && modelEntryId) {
    try {
      const config = await prepareConfig(
        db,
        projectId,
        { harnessBuildId, modelEntryId, settings },
        limits,
      );
      baselineId = await config.use(ownerId);
    } catch (error) {
      const reason = problem(error);
      const field = /harness/i.test(reason)
        ? 'harnessBuildId'
        : /modelEntryId|Model entry|Model —/i.test(reason)
          ? 'modelEntryId'
          : 'settings';
      problems.push({ field, reason });
    }
  } else if (harnessBuildId || modelEntryId)
    problems.push({
      field: harnessBuildId ? 'modelEntryId' : 'harnessBuildId',
      reason: 'Choose a harness build and model together.',
    });
  if (execution.spendingCap?.unit === 'usd') {
    const { leftUsd } = await budget(db, projectId);
    if (leftUsd !== null && execution.spendingCap.amount > leftUsd)
      problems.push({ field: 'spendingCap', reason: 'Above the remaining project budget.' });
  }
  return { baselineId, problems };
}

export async function readDefaults(
  db: Prisma.TransactionClient,
  projectId: string,
  limits: LimitsInForce,
  execution: Execution,
): Promise<ProjectDefaults> {
  const { reviewMode, defaults } = await storedDefaults(db, projectId);
  const values =
    defaults ??
    projectPlanSchema.parse({
      harnessBuildId: null,
      modelEntryId: null,
      settings: {
        temperature: null,
        thinkingEffort: null,
        maxOutputTokens: null,
        stepBudget: 30,
        tokenBudget: 200000,
      },
      execution,
      trialsPerTask: emptyPlan.trialsPerTask,
      analysis: emptyPlan.analysis,
    });
  const problems = defaults ? (await checkDefaults(db, projectId, values, limits)).problems : [];
  return defaultsSchema.parse({ ...values, reviewMode, problems });
}

export async function registryPrices(db: Prisma.TransactionClient): Promise<Plan['prices']> {
  const models = await db.modelEntry.findMany({
    where: { state: 'approved' },
    select: {
      id: true,
      currentVersion: { select: { inputPricePerMillion: true, outputPricePerMillion: true } },
    },
  });
  const prices: Plan['prices'] = {};
  for (const { id, currentVersion: v } of models) {
    if (v?.inputPricePerMillion && v.outputPricePerMillion)
      prices[id] = {
        inputUsdPerMillion: v.inputPricePerMillion.toNumber(),
        outputUsdPerMillion: v.outputPricePerMillion.toNumber(),
      };
  }
  return prices;
}

export async function startingPlan(
  db: Prisma.TransactionClient,
  projectId: string,
  limits: LimitsInForce,
  execution: Execution,
  ownerId: string,
): Promise<Plan> {
  const { defaults } = await storedDefaults(db, projectId);
  const prices = await registryPrices(db);
  if (!defaults) return { ...emptyPlan, execution, prices };
  const { baselineId, problems } = await checkDefaults(db, projectId, defaults, limits, ownerId);
  return {
    ...emptyPlan,
    prices,
    baselineId,
    trialsPerTask: defaults.trialsPerTask,
    analysis: defaults.analysis,
    execution: {
      ...defaults.execution,
      spendingCap: problems.some((p) => p.field === 'spendingCap')
        ? null
        : defaults.execution.spendingCap,
    },
  };
}
