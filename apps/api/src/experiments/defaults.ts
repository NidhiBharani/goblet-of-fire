import { registryPrices } from './registry-prices.js';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import { resolveConfig } from '../configs/resolve-config.js';
import { selectMatrix } from './matrix.js';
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
  const defaults = projectPlanSchema.nullable().parse(project.experimentDefaults);
  if (defaults?.analysis.groupBy === 'agent') defaults.analysis.groupBy = 'measure';
  return {
    reviewMode: project.startingMode,
    defaults,
  };
}

export async function checkBaseline(
  db: Prisma.TransactionClient,
  projectId: string,
  { modelConfigVersionId, harnessConfigVersionId }: ProjectPlan,
) {
  if (!modelConfigVersionId && !harnessConfigVersionId) return;
  if (!modelConfigVersionId || !harnessConfigVersionId)
    throw new BadRequestException(
      'Choose both a model config version and a harness config version.',
    );
  await resolveConfig(db, projectId, { modelConfigVersionId, harnessConfigVersionId });
}

async function checkDefaults(
  db: Prisma.TransactionClient,
  projectId: string,
  defaults: ProjectPlan,
  limits: LimitsInForce,
) {
  const { execution } = defaults;
  const problems: ProjectDefaults['problems'] = findOverLimits(
    { ...emptyPlan, execution },
    [],
    limits,
  ).map((o) => ({ field: o.setting ?? 'execution', reason: o.text }));
  try {
    await checkBaseline(db, projectId, defaults);
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    problems.push({ field: 'baseline', reason: error.message });
  }
  if (execution.spendingCap?.unit === 'usd') {
    const { leftUsd } = await budget(db, projectId);
    if (leftUsd !== null && execution.spendingCap.amount > leftUsd)
      problems.push({ field: 'spendingCap', reason: 'Above the remaining project budget.' });
  }
  return problems;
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
      modelConfigVersionId: null,
      harnessConfigVersionId: null,
      execution,
      trialsPerTask: emptyPlan.trialsPerTask,
      analysis: emptyPlan.analysis,
    });
  const problems = defaults ? await checkDefaults(db, projectId, values, limits) : [];
  return defaultsSchema.parse({ ...values, reviewMode, problems });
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
  const problems = await checkDefaults(db, projectId, defaults, limits);
  const plan: Plan = {
    ...emptyPlan,
    prices,
    trialsPerTask: defaults.trialsPerTask,
    analysis: defaults.analysis,
    execution: {
      ...defaults.execution,
      spendingCap: problems.some((p) => p.field === 'spendingCap')
        ? null
        : defaults.execution.spendingCap,
    },
  };
  const { modelConfigVersionId, harnessConfigVersionId } = defaults;
  if (
    modelConfigVersionId &&
    harnessConfigVersionId &&
    !problems.some((p) => p.field === 'baseline')
  )
    await selectMatrix(
      db,
      projectId,
      plan,
      {
        modelConfigVersionIds: [modelConfigVersionId],
        harnessConfigVersionIds: [harnessConfigVersionId],
      },
      ownerId,
    );
  return plan;
}
