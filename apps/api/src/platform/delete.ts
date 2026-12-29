import { Prisma } from '../generated/prisma/client.js';
import { retainSpend } from '../experiments/project-budget.js';
import { ConflictException } from '@nestjs/common';
import type { Tx } from '../accounts/people.js';
import { deleteConflict, type ItemAnswer } from './platform.schema.js';

async function removeExperiment(tx: Tx, experimentId: string, projectId: string) {
  const where = { experimentId };
  const members = await tx.trial.findMany({ where: { run: where }, select: { id: true } });
  const originals = members.map((t) => t.id);
  const checks = await tx.crossCheck.findMany({
    where: { trialId: { in: originals } },
    select: { id: true },
  });
  const crossCheckId = { in: checks.map((c) => c.id) };
  const extra = await tx.trial.findMany({ where: { crossCheckId }, select: { id: true } });
  const trialId = { in: [...originals, ...extra.map((t) => t.id)] };
  const attempt = { trialId };
  await retainSpend(tx, projectId, trialId.in);
  await tx.reportDraft.deleteMany({ where });
  await tx.runEvent.deleteMany({ where });
  await tx.revisedResults.deleteMany({ where });
  await tx.failureLabel.deleteMany({ where: { trialId } });
  await tx.diagnosis.deleteMany({ where: { trialId } });
  await tx.crossCheckEstimate.deleteMany({ where: { trialId } });
  await tx.testReply.deleteMany({ where: { trialId } });
  await tx.trialScore.deleteMany({ where: { trialId } });
  await tx.platformModelCall.deleteMany({ where: { trialId } });
  await tx.modelCall.deleteMany({ where: { attempt } });
  await tx.traceEvent.deleteMany({ where: { attempt } });
  await tx.attempt.deleteMany({ where: { trialId } });
  await tx.trial.deleteMany({ where: { crossCheckId } });
  await tx.crossCheck.deleteMany({ where: { id: crossCheckId } });
  await tx.trial.deleteMany({ where: { id: trialId } });
  await tx.run.deleteMany({ where });
  await tx.scoreVersion.deleteMany({ where });
  await tx.experimentResults.deleteMany({ where });
  await tx.statisticalCalibration.deleteMany({ where });
  await tx.experiment.updateMany({
    where: { copiedFromId: experimentId },
    data: { copiedFromId: null },
  });
  await tx.experiment.delete({ where: { id: experimentId } });
}

export async function removeItem(tx: Tx, { kind, id, projectId }: ItemAnswer, callerId: string) {
  if (kind === 'task_set') {
    if (await tx.task.findFirst({ where: { taskSetId: id } }))
      throw new ConflictException('This set still owns tasks, including archived tasks.');
    if (await tx.taskSetVersion.findFirst({ where: { setId: id } }))
      throw new ConflictException('A set with published versions can only be archived.');
    await tx.taskSet.delete({ where: { id } });
    return;
  }
  if (kind === 'deployment') {
    const deployment = await tx.deployment.findUniqueOrThrow({ where: { id } });
    if (deployment.enabled)
      throw new ConflictException('Disable this deployment before deleting it.');
    if (deployment.legacyAgentId)
      throw new ConflictException(
        'Migrated deployments retain their publication history. Archive this deployment instead.',
      );
  }
  // Wait for shared locks held by config selection and resource validation.
  // The following dependency query must see any pins those transactions saved.
  const libraryTables: Partial<Record<ItemAnswer['kind'], Prisma.Sql>> = {
    model_config: Prisma.sql`"ModelConfig"`,
    harness_config: Prisma.sql`"HarnessConfig"`,
    skill: Prisma.sql`"Skill"`,
    seed_memory: Prisma.sql`"SeedMemory"`,
  };
  const table = libraryTables[kind];
  if (table)
    await tx.$executeRaw`SELECT 1 FROM ${table} WHERE id=${id}::uuid AND "projectId"=${projectId}::uuid FOR UPDATE`;
  const dependents = deleteConflict.shape.dependents.parse(
    await tx.$queryRaw`SELECT DISTINCT d.kind, d.id,
    CASE WHEN trial.id IS NOT NULL THEN task.name || ', trial ' || trial.index || ' · ' || config.name
    WHEN d.kind='chat' THEN coalesce(person.name, 'API key') || ', ' || to_char(chat."createdAt" AT TIME ZONE 'UTC', 'FMDD Mon YYYY')
    ELSE d.name END AS name,
    -- A chat opens only for the person who had it.
    CASE WHEN d.kind IN ('historical_agent','api_key','saved_setup','profile') THEN NULL WHEN d.kind='chat' AND chat."accountId" IS DISTINCT FROM ${callerId}::uuid THEN NULL ELSE '/projects/' || ${projectId}::text || '/' ||
    CASE d.kind
    WHEN 'harness_config' THEN 'harness-configs/' || d.id
    WHEN 'deployment' THEN (SELECT channel::text FROM "Deployment" WHERE id=d.id) || '-deployments?deployment=' || d.id
    WHEN 'project_defaults' THEN 'settings'
    WHEN 'experiment' THEN 'experiments/' || d.id
    WHEN 'report' THEN 'experiments/' || d.id || '/report?version=' || substring(d.name from '[0-9]+$')
    WHEN 'report_decision' THEN 'experiments/' || ${id}::text || '/report?version=' || decision.number
    WHEN 'run' THEN 'runs/' || d.id
    WHEN 'chat' THEN 'chats/' || d.id
    WHEN 'live_config' THEN 'configs/' || d.id
    WHEN 'config' THEN 'configs/' || (SELECT v.id FROM "ConfigVersion" v WHERE v."configId"=d.id ORDER BY number DESC LIMIT 1)
    WHEN 'task_set' THEN 'tasks'
    WHEN 'task' THEN 'tasks/' || d.id || '/versions'
    WHEN 'calibration_reply' THEN 'trials/' || reply."trialId"
    ELSE 'trials/' || d.id
    END END AS "openAt"
    FROM managed_dependents(${kind},${id}::uuid) d
    LEFT JOIN "ReportDecision" decision ON d.kind='report_decision' AND decision.id=d.id
    LEFT JOIN "AddedReply" reply ON d.kind='calibration_reply' AND reply.id=d.id
    LEFT JOIN "Trial" trial ON d.kind IN ('trial','suggestion_response') AND trial.id=d.id
    LEFT JOIN "TaskVersion" tv ON tv.id=trial."taskVersionId"
    LEFT JOIN "Task" task ON task.id=tv."taskId"
    LEFT JOIN "ConfigVersion" cv ON cv.id=trial."configVersionId"
    LEFT JOIN "Config" config ON config.id=cv."configId"
    LEFT JOIN "Chat" chat ON d.kind='chat' AND chat.id=d.id
    LEFT JOIN "Account" person ON person.id=chat."accountId"
    ORDER BY kind, name`,
  );
  if (dependents.length)
    throw new ConflictException({ message: 'Other work still depends on this item.', dependents });
  await tx.$executeRaw`SET LOCAL goblet.delete_item = 'on'`;
  await tx.versionDraft.deleteMany({ where: { itemId: id } });
  switch (kind) {
    case 'deployment':
      await tx.deploymentChange.deleteMany({ where: { deploymentId: id } });
      await tx.deployment.delete({ where: { id } });
      break;
    case 'saved_setup':
      await tx.savedSetup.delete({ where: { id } });
      break;
    case 'model_config':
    case 'harness_config':
    case 'skill':
    case 'seed_memory': {
      // All references have been checked, including private chats and draft plans.
      const orphaned = await tx.$queryRaw<
        { id: string; parent: string }[]
      >`SELECT * FROM library_snapshots(${kind},${id}::uuid)`;
      if (orphaned.length) {
        await tx.configVersion.deleteMany({ where: { id: { in: orphaned.map((s) => s.id) } } });
        await tx.config.deleteMany({
          where: { projectId, id: { in: orphaned.map((s) => s.parent) }, versions: { none: {} } },
        });
      }
      if (kind === 'model_config') {
        await tx.modelConfigVersion.deleteMany({ where: { configId: id } });
        await tx.modelConfig.delete({ where: { id } });
      } else if (kind === 'harness_config') {
        await tx.harnessConfigVersion.deleteMany({ where: { configId: id } });
        await tx.harnessConfig.delete({ where: { id } });
      } else if (kind === 'skill') {
        await tx.skillVersion.deleteMany({ where: { skillId: id } });
        await tx.skill.delete({ where: { id } });
      } else {
        await tx.seedMemoryVersion.deleteMany({ where: { seedMemoryId: id } });
        await tx.seedMemory.delete({ where: { id } });
      }
      break;
    }
    case 'experiment':
      return removeExperiment(tx, id, projectId);
    case 'config':
      for (const version of await tx.configVersion.findMany({
        where: { configId: id },
        orderBy: { number: 'desc' },
        select: { id: true },
      }))
        await tx.configVersion.delete({ where: version });
      await tx.config.delete({ where: { id } });
      break;
    case 'profile':
      for (const version of await tx.behaviourProfileVersion.findMany({
        where: { profileId: id },
        orderBy: { number: 'desc' },
        select: { id: true },
      }))
        await tx.behaviourProfileVersion.delete({ where: version });
      await tx.behaviourProfile.delete({ where: { id } });
      break;
    case 'task': {
      const taskId = id;
      const versions = await tx.taskVersion.findMany({ where: { taskId }, select: { id: true } });
      await tx.rubricTest.deleteMany({ where: { versionId: { in: versions.map((v) => v.id) } } });
      await tx.testReply.deleteMany({ where: { taskId } });
      await tx.taskReview.deleteMany({ where: { taskId } });
      await tx.taskValidation.deleteMany({ where: { version: { taskId } } });
      await tx.taskVersionState.deleteMany({ where: { version: { taskId } } });
      await tx.taskDraft.deleteMany({ where: { taskId } });
      await tx.taskVersion.deleteMany({ where: { taskId } });
      await tx.$executeRaw`UPDATE "TaskSet" SET "taskIds"=array_remove("taskIds",${id}::uuid) WHERE ${id}::uuid=ANY("taskIds")`;
      await tx.task.delete({ where: { id } });
      break;
    }
  }
}
