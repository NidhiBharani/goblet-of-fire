import { RecordedPages } from '../platform/demo.js';
import { trialTarget } from './trial-target.js';
import { suggestions } from './suggestions.js';
import { Trials } from './trials.js';
import { evidenceText, oracleFailure, oracleFailures } from './oracle-failures.js';
import { toJson } from '../database/to-json.js';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import type { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { officialScore } from '../judge/score-versions.js';
import { effectiveResult, resultFields } from './effective-result.js';
import {
  categorySchema,
  diagnosisInput,
  oraclePagination,
  acceptSuggestion,
  rejectSuggestion,
  filtersSchema,
  labelInput,
  type Failures,
  type TrialFilters,
} from './failures.schema.js';
import { readRunOrder } from '../experiments/experiment-trials.js';
import { planSchema } from '../experiments/plan.js';

export async function failedTrial(
  db: Prisma.TransactionClient,
  projectId: string,
  id: string,
  correct = false,
) {
  if (!isId(id)) throw new NotFoundException();
  const trial = await db.trial.findUnique({
    where: { id, projectId },
    include: { run: true, taskVersion: true },
  });
  if (!trial) throw new NotFoundException();
  const experiment = trial.run
    ? await db.experiment.findUniqueOrThrow({ where: { id: trial.run.experimentId } })
    : null;
  const official = experiment ? await officialScore(db, experiment.id) : null;
  const { scores, diagnoses, attempts } = await db.trial.findUniqueOrThrow({
    where: { id },
    select: {
      ...resultFields(official?.number ?? 1),
      attempts: { orderBy: { number: 'desc' }, take: 1, select: { ending: true } },
    },
  });
  const score = scores[0],
    previous = diagnoses[0];
  const result = effectiveResult(attempts[0]?.ending, score, previous);
  if (
    !(
      result?.startsWith('failed_') ||
      (correct && previous && result?.startsWith('not_scored_'))
    ) ||
    ['planned', 'queued', 'running', 'cancelled'].includes(trial.state) ||
    (!score && ['completed', 'timed_out'].includes(trial.state))
  )
    throw new ConflictException('Choose a failed trial.');
  return { trial, experiment, previous, score, result };
}

@Controller('projects/:projectId')
export class FailuresController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Trials) private readonly trials: Trials,
  ) {}
  @Put('trials/:trialId/category')
  @Needs('trial.label', trialTarget)
  async label(
    @Param('projectId') projectId: string,
    @Param('trialId') trialId: string,
    @Body({ schema: labelInput }) input: z.infer<typeof labelInput>,
    @CurrentCaller() caller: Caller,
  ) {
    await failedTrial(this.db, projectId, trialId);
    return this.db.failureLabel.create({
      data: {
        trialId,
        ...input,
        note: input.note ?? null,
        source: 'person',
        byId: caller.id,
        evidence: [],
      },
    });
  }

  @Get('trials/:trialId/suggestions')
  @Needs('experiment.view', trialTarget)
  async offers(@Param('projectId') projectId: string, @Param('trialId') id: string) {
    const target = await failedTrial(this.db, projectId, id, true);
    return suggestions(this.db, projectId, id, target.score?.number ?? 1, !!target.previous);
  }
  @Post('trials/:trialId/suggestions/:id/accept')
  @Needs(['trial.label', 'trial.diagnose'], trialTarget)
  accept(
    @Param() p: { projectId: string; trialId: string; id: string },
    @Body({ schema: acceptSuggestion }) body: z.infer<typeof acceptSuggestion>,
    @CurrentCaller() caller: Caller,
  ) {
    return this.record(p.projectId, p.trialId, caller, { id: p.id, ...body });
  }
  @Post('trials/:trialId/suggestions/:id/reject')
  @Needs('trial.label', trialTarget)
  reject(
    @Param() p: { projectId: string; trialId: string; id: string },
    @Body({ schema: rejectSuggestion }) body: z.infer<typeof rejectSuggestion>,
    @CurrentCaller() caller: Caller,
  ) {
    return this.record(p.projectId, p.trialId, caller, { id: p.id, ...body });
  }

  @Get('oracle-failures')
  @Needs('trial.diagnose', projectInAddress)
  listFailures(
    @Param('projectId') projectId: string,
    @Query({ schema: oraclePagination }) page: z.infer<typeof oraclePagination>,
  ) {
    return oracleFailures(this.db, projectId, page);
  }

  @Get('trials/:trialId/oracle-failure')
  @Needs('trial.diagnose', trialTarget)
  async inspect(@Param('projectId') projectId: string, @Param('trialId') trialId: string) {
    return oracleFailure(await this.trials.read(projectId, trialId, false));
  }

  @Post('trials/:trialId/oracle-diagnoses')
  @Needs('trial.diagnose', trialTarget)
  oracleDiagnosis(
    @Param('projectId') projectId: string,
    @Param('trialId') trialId: string,
    @Body({ schema: diagnosisInput }) input: z.infer<typeof diagnosisInput>,
    @CurrentCaller() caller: Caller,
  ) {
    return this.record(
      projectId,
      trialId,
      caller,
      { ...input, note: evidenceText(input.note) },
      'oracle',
    );
  }

  @Post('trials/:trialId/diagnoses')
  @Needs('trial.diagnose', trialTarget)
  async diagnose(
    @Param('projectId') projectId: string,
    @Param('trialId') trialId: string,
    @Body({ schema: diagnosisInput }) input: z.infer<typeof diagnosisInput>,
    @CurrentCaller() caller: Caller,
  ) {
    return this.record(projectId, trialId, caller, input);
  }

  private record(
    projectId: string,
    trialId: string,
    caller: Caller,
    choice:
      | z.infer<typeof diagnosisInput>
      | { id: string; note: string }
      | { id: string; reason: string },
    source: 'human' | 'oracle' = 'human',
  ) {
    if (!isId(trialId)) throw new NotFoundException();
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Experiment" e JOIN "Run" r ON r."experimentId"=e.id JOIN "Trial" t ON t."runId"=r.id WHERE t.id=${trialId}::uuid AND t."projectId"=${projectId}::uuid FOR UPDATE OF e`;
      await tx.$executeRaw`SELECT 1 FROM "Trial" WHERE id=${trialId}::uuid AND "projectId"=${projectId}::uuid FOR UPDATE`;
      const { trial, experiment, score, previous } = await failedTrial(
        tx,
        projectId,
        trialId,
        true,
      );
      let input: z.infer<typeof diagnosisInput>;
      if ('id' in choice) {
        if (previous) throw new ConflictException('Already diagnosed.');
        const offered = (await suggestions(tx, projectId, trialId, score?.number ?? 1, false)).find(
          (s) => s.id === choice.id && s.state === 'offered',
        );
        if (!offered) throw new NotFoundException();
        const response = { ...offered, state: 'reason' in choice ? 'rejected' : 'accepted' };
        await tx.suggestionResponse.create({
          data: {
            trialId,
            suggestionId: choice.id,
            byId: caller.id,
            reason: 'reason' in choice ? choice.reason : null,
            evidence: toJson(response),
          },
        });
        if ('reason' in choice) return response;
        input = { note: choice.note, cause: offered.cause };
      } else input = choice;
      if (
        input.crossCheckId &&
        !(await tx.crossCheck.findFirst({ where: { id: input.crossCheckId, trialId } }))
      )
        throw new NotFoundException();
      return tx.diagnosis.create({
        data: {
          ...input,
          source,
          suggestionId: 'id' in choice ? choice.id : null,
          crossCheckId: input.crossCheckId ?? null,
          trialId,
          byId: caller.id,
          number: (previous?.number ?? 0) + 1,
          taskVersionId: score?.taskVersionId ?? trial.taskVersionId,
          afterCompletion:
            !!experiment &&
            (experiment.state === 'completed' || experiment.state.startsWith('cancelled')),
        },
      });
    });
  }

  @RecordedPages()
  @Get('experiments/:experimentId/failures')
  @Needs('experiment.view', projectInAddress)
  async failures(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Query({ schema: filtersSchema }) q: TrialFilters,
  ): Promise<Failures> {
    const experiment = isId(id)
      ? await this.db.experiment.findUnique({ where: { id, projectId } })
      : null;
    if (!experiment) throw new NotFoundException();
    const { state } = experiment;
    if (state !== 'completed') return { state, configs: [], rows: [], toClassify: [] };
    const plan = planSchema.parse(experiment.plan);
    const trials = await readRunOrder(this.db, id, { ...q, 'counts-as': 'failed' }, plan);
    const versions = await this.db.configVersion.findMany({
      where: { runs: { some: { experimentId: id } } },
      include: { config: true },
    });
    const configs = versions
      .map((v) => ({
        configVersionId: v.id,
        name: v.config.name,
        baseline: v.id === plan.baselineId,
      }))
      .sort((a, b) => Number(b.baseline) - Number(a.baseline));
    const rows = categorySchema.options.map((category) => {
      const group = trials.filter((t) => t.category === category);
      const count = (id: string | null) => group.filter((t) => t.configVersionId === id).length;
      const base = count(plan.baselineId);
      return {
        category,
        counts: configs.map(({ configVersionId }) => ({
          configVersionId,
          failed: count(configVersionId),
          change: count(configVersionId) - base,
        })),
      };
    });
    return {
      state,
      configs,
      rows,
      toClassify: trials.filter((t) => t.category === 'unknown').map((t) => t.id),
    };
  }
}
