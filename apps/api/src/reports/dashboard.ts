import { traceCost } from './trace-cost.js';
import { covers } from '../access/access.guard.js';
import { customRoles } from '../platform/roles.js';
import { budget } from '../experiments/project-budget.js';
import { platformGrants, projectGrants, type Caller } from '../access/caller.js';
import { accessRequestSchema } from '../accounts/account.schema.js';
import { deploymentUsage } from './deployment-usage.js';
import { planSchema } from '../experiments/plan.js';
import { summary } from '../reviews/reviews.js';
import type { Db } from '../trail/sources.js';
import type { CheckReply } from './check-reply.js';
import { dashboardSchema, type Dashboard } from './dashboard.schema.js';
import { listRuns } from './runs.js';
import type { Filters, RunRow } from './runs.schema.js';
import { snapshotSchema } from './report.schema.js';

async function pending(db: Db, projectId: string, caller: Caller, owners: Map<string, string>) {
  const ids = [...owners.keys()];
  const root = '/projects/' + projectId;
  const grants = { ...platformGrants(caller), ...projectGrants(caller, projectId) };
  const pendingActions: Dashboard['pendingActions'] = [];
  let decisionRequired: Dashboard['decisionRequired'] = null;
  const versions = await db.reportVersion.findMany({
    where: { experimentId: { in: ids } },
    orderBy: [{ publishedAt: 'desc' }, { number: 'desc' }],
  });
  const decided = await db.reportDecision.findMany({
    where: { experimentId: { in: ids } },
    select: { experimentId: true, number: true },
  });
  for (const v of versions) {
    if (decided.some((d) => d.experimentId === v.experimentId && d.number === v.number)) continue;
    const { name, recommendation, conclusion } = snapshotSchema
      .pick({ name: true, recommendation: true, conclusion: true })
      .strip()
      .parse(v.snapshot);
    const action = {
      kind: 'decision' as const,
      name,
      waitsFor: 'Decision maker',
      since: v.publishedAt.toISOString(),
      openAt: root + '/experiments/' + v.experimentId + '/report/versions/' + String(v.number),
    };
    decisionRequired ??= {
      ...action,
      experimentId: v.experimentId,
      number: v.number,
      recommendation,
      conclusion,
    };
    const ownerId = owners.get(v.experimentId);
    if (ownerId && covers(grants['report.decide'], caller, { projectId, ownerId }))
      pendingActions.push(action);
  }
  if (grants['rubric.view']) {
    const archived = await db.task.findMany({
      where: { projectId, archivedAt: { not: null } },
      select: { id: true },
    });
    const reviews = await db.taskReview.findMany({
      where: { projectId, state: 'open', taskId: { notIn: archived.map((t) => t.id) } },
    });
    for (const review of reviews) {
      if (!covers(grants['rubric.view'], caller, { projectId, ownerId: review.authorId })) continue;
      const r = await summary(db, review, caller);
      pendingActions.push({
        kind: 'task_review',
        name: r.key + ', version ' + String(r.number),
        waitsFor: r.reviewer ?? 'Reviewer',
        since: r.assignedAt,
        openAt: root + '/reviews/' + r.id,
      });
    }
  }
  if (grants['user.manage']) {
    const people = await db.account.findMany({
      where: { emailConfirmedAt: { not: null }, deactivatedAt: null, admin: false },
      select: {
        id: true,
        name: true,
        email: true,
        admin: true,
        emailConfirmedAt: true,
        roles: true,
      },
    });
    const custom = await customRoles(
      db,
      people.flatMap((p) => p.roles),
    );
    const requests = await db.accessRequest.findMany();
    for (const person of people) {
      const add = (name: string, since: Date) =>
        pendingActions.push({
          kind: 'access_request',
          name,
          waitsFor: 'Admin',
          since: since.toISOString(),
          openAt: root + '/people?accountId=' + person.id,
        });
      if (!person.roles.length && person.emailConfirmedAt) {
        add(person.email, person.emailConfirmedAt);
        continue;
      }
      const held = {
        ...platformGrants({ ...person, custom }),
        ...projectGrants({ ...person, custom }, projectId),
      };
      for (const request of requests) {
        const [id, permission, project] = request.key.split('/');
        if (id !== person.id || (project && project !== projectId)) continue;
        const key = accessRequestSchema.shape.permission.safeParse(permission).data;
        if (key && !held[key]) add(person.email + ' · ' + key, request.askedAt);
      }
    }
  }
  pendingActions.sort((a, b) => b.since.localeCompare(a.since));
  return { decisionRequired, pendingActions };
}

export async function dashboard(
  db: Db,
  url: string,
  checks: CheckReply,
  projectId: string,
  caller: Caller,
  q: Filters,
): Promise<Dashboard> {
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const demo = project.demo;
  const experiments = demo
    ? []
    : await db.experiment.findMany({
        where: { projectId, archivedAt: null, runs: { some: {} } },
        select: { id: true, ownerId: true, plan: true, runs: { select: { id: true } } },
      });
  const history: RunRow[] = [];
  const hypotheses = new Map<string, string>();
  // Shared tasks belong to one experiment here. Unrelated task sets must not erase a run's figures.
  for (const e of experiments) {
    hypotheses.set(e.id, planSchema.parse(e.plan).hypothesis);
    const { runs } = await listRuns(
      db,
      url,
      checks,
      projectId,
      q,
      e.runs.map((r) => r.id),
    );
    history.push(...runs);
  }
  history.sort((a, b) => a.number - b.number);
  const open = (r: RunRow) =>
    '/projects/' +
    projectId +
    '/experiments/' +
    r.experiment.id +
    (r.state === 'completed' ? '/results' : '/run');
  const runs = history.map((r) => ({
    ...r,
    verdict: r.verdict ?? 'no_verdict',
    openAt: open(r),
    whatWasTried: hypotheses.get(r.experiment.id) ?? r.experiment.name,
  }));
  const completed = history
    .filter((r) => r.state === 'completed')
    .sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? '') || b.number - a.number);
  const latest = completed[0]?.experiment.id;
  const latestRuns = completed.filter((r) => r.experiment.id === latest);
  const baseline = latestRuns.find((r) => r.role === 'baseline');
  const trace = baseline ? await traceCost(db, baseline.experiment.id, baseline.id) : undefined;
  const estimate =
    trace?.baselineUsd != null && baseline?.totalTrials
      ? trace.baselineUsd / baseline.totalTrials
      : null;
  const period = baseline?.endedAt ?? baseline?.experiment.name ?? 'Latest completed experiment';
  const latestVerdicts = completed
    .filter((r) => r.role === 'compared')
    .map((r) => ({
      experimentId: r.experiment.id,
      name: r.experiment.name,
      config: r.configVersion.name,
      configVersionId: r.configVersion.versionId,
      baseline:
        completed.find((b) => b.role === 'baseline' && b.experiment.id === r.experiment.id)
          ?.configVersion.name ?? 'Baseline',
      verdict: r.verdict ?? 'no_verdict',
      points: r.recorded?.main_tasks?.points ?? null,
      interval: r.recorded?.main_tasks?.interval ?? null,
      reasons: r.recorded?.stopped_by.map((rule) => rule.fix) ?? [],
      endedAt: r.endedAt,
      openAt: open(r),
    }));
  // A historical run can retain its per-agent breakdown. New plans compare configs directly.
  const historical =
    latest && experiments.some((e) => e.id === latest && planSchema.parse(e.plan).agentIds?.length);
  const byConfigAndAgent = latestRuns.map((r) => ({
    configVersionId: r.configVersion.versionId,
    passRate: r.passRate,
    agents: (historical ? r.byAgent : []).map((a) => ({
      id: a.agentId,
      name: r.taskVersions.find((t) => t.agent?.id === a.agentId)?.agent?.name ?? a.agentId,
      passRate: a.passRate,
    })),
  }));
  const monthly = demo ? null : await budget(db, projectId);
  const grants = { ...platformGrants(caller), ...projectGrants(caller, projectId) };
  const usage = await deploymentUsage(
    db,
    !demo && grants['deployment.view'] === 'yes' ? projectId : null,
  );
  return dashboardSchema.parse({
    ...(demo
      ? { decisionRequired: null, pendingActions: [] }
      : await pending(db, projectId, caller, new Map(experiments.map((e) => [e.id, e.ownerId])))),
    baselinePassRate: { value: baseline?.passRate?.value ?? null, period },
    traceCost: trace,
    costPerTrial: {
      value: baseline?.costPerTrial?.value ?? estimate,
      period,
      ...(baseline?.costPerTrial == null && estimate !== null ? { estimated: true } : {}),
    },
    budgetUsed: {
      value: monthly?.spentUsd ?? null,
      period: monthly?.month ?? new Date().toISOString().slice(0, 7),
      comparedWith: monthly?.amountUsd ?? 'No budget set',
      unknownPriceCalls: monthly?.unknownPriceCalls ?? 0,
    },
    ...usage,
    runs,
    latestVerdicts,
    byConfigAndAgent,
  });
}
