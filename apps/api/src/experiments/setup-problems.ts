import { BadRequestException } from '@nestjs/common';
import { checkConfig, explainRefusal } from '../capabilities/check-config.js';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { MadeExperiment } from './experiment.schema.js';
import { findOverLimits } from './over-limits.js';
import type { Plan } from './plan.js';
import { previewCopy } from './preview-copy.js';
import { budget } from './project-budget.js';

export async function setupProblems(
  db: Prisma.TransactionClient,
  projectId: string,
  plan: Plan,
  parts: Parameters<typeof previewCopy>[1],
  limits: LimitsInForce,
) {
  const preview = previewCopy(plan, parts);
  const issues: NonNullable<MadeExperiment['notMatched']> = [];
  const report = (part: string, name: string, reason: string) =>
    issues.push({ part, name, reason });
  function checkItem(part: string, id: string, row: ({ name: string } & object) | undefined) {
    if (!row) report(part, id, 'Gone');
    else if ('archivedAt' in row && row.archivedAt) report(part, row.name, 'Archived');
    else if ('disabled' in row && row.disabled) report(part, row.name, 'Disabled');
  }
  const tasks = await db.taskVersion.findMany({
    where: { id: { in: plan.tasks.map((t) => t.taskVersionId) }, task: { projectId } },
    include: { task: true },
  });
  for (const { taskVersionId: id } of plan.tasks)
    checkItem('Task', id, tasks.find((t) => t.id === id)?.task);
  for (const t of preview.tasks) for (const reason of t.misfits) report('Task', t.name, reason);
  for (const id of [plan.baselineId, ...plan.compared.map((c) => c.configVersionId)]) {
    if (!id) continue;
    const version = parts.configVersions.find((v) => v.versionId === id);
    const stored = await db.configVersion.findUnique({
      where: { id, config: { projectId } },
      include: { config: true },
    });
    checkItem('Config', id, stored?.config);
    if (!version) continue;
    const { harness, harnessBuildId, name } = version;
    if (!parts.harnessBuilds.some((h) => h.id === harnessBuildId))
      report('Harness build', harness.name + ' ' + harness.version, 'Missing or disabled');
    try {
      for (const refusal of await checkConfig(db, version))
        report(
          refusal.setting === 'modelEntryId' ? 'Model entry' : 'Config',
          refusal.setting === 'modelEntryId' ? version.model : name,
          explainRefusal(refusal),
        );
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      report('Config', name, error.message);
    }
  }
  for (const c of preview.configs) for (const reason of c.misfits) report('Config', c.name, reason);
  for (const over of findOverLimits(plan, [], limits))
    report('Execution', over.setting ?? 'Limit', over.text);
  const cap = plan.execution.spendingCap;
  if (cap?.unit === 'usd') {
    const { leftUsd } = await budget(db, projectId);
    if (leftUsd !== null && cap.amount > leftUsd)
      report('Execution', 'Spending cap', 'Above the remaining project budget.');
  }
  return issues;
}
