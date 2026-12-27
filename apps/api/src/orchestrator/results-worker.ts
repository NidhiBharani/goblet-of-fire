import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import {
  parseComparisonResult,
  type ComparisonRequest,
  type ComparisonResult,
} from '@goblet/contracts';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { readComparisonRequest } from '../experiments/comparison-request.js';
import { SETTINGS, type Settings } from '../settings.js';
import { callInternal, PlatformFault } from './internal-call.js';

const LOOK_EVERY_MS = 1_000;
/** The wait after the results of an experiment could not be worked out. */
const TRY_AGAIN_MS = 5_000;
/** Resampling many trials takes longer than any other call to the grading service. */
const ANSWER_LIMIT_MS = 5 * 60_000;

/**
 * Has the grading service compare the configs of each completed experiment, and stores its answers.
 * An experiment without results is found in the database, so one that was completed while the grading
 * service or the orchestrator was away gets them later.
 */
@Injectable()
export class ResultsWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(ResultsWorker.name);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  onApplicationBootstrap(): void {
    void this.lookForever();
  }

  private async lookForever(): Promise<never> {
    for (;;) await setTimeout((await this.look()) ? LOOK_EVERY_MS : TRY_AGAIN_MS);
  }

  /** Whether every completed experiment has its results now. It never throws. */
  private async look(): Promise<boolean> {
    let allDone = true;
    try {
      const without = await this.database.experiment.findMany({
        where: { state: 'completed', results: null },
        select: { id: true },
        orderBy: [{ lockedAt: 'asc' }, { id: 'asc' }],
      });
      for (const { id } of without) {
        try {
          await this.workOut(id);
        } catch (error) {
          // One that fails does not keep the others waiting.
          allDone = false;
          this.logger.warn(`Experiment ${id} has no results yet: ${String(error)}`);
        }
      }
    } catch (error) {
      allDone = false;
      this.logger.warn(`Cannot look for completed experiments: ${String(error)}`);
    }
    return allDone;
  }

  /** Both forms are stored together, so that no view has to work one out (ADR-0011). */
  private async workOut(experimentId: string): Promise<void> {
    const request = await readComparisonRequest(this.database, experimentId);
    const countedAsFailures = await this.compare({
      ...request,
      awaiting_diagnosis: 'count_as_failures',
    });
    const leftOut = await this.compare({ ...request, awaiting_diagnosis: 'leave_out' });
    const trials = request.tasks.flatMap(({ baseline, configs }) => [
      ...baseline,
      ...configs.flatMap((config) => config.trials),
    ]);
    await this.database.experimentResults.create({
      data: {
        experimentId,
        awaitingDiagnosis: trials.filter(({ result }) => result === 'awaiting_diagnosis').length,
        countedAsFailures: toJson(countedAsFailures),
        leftOut: toJson(leftOut),
      },
    });
  }

  private async compare(request: ComparisonRequest): Promise<ComparisonResult> {
    const address = new URL('/compare', this.settings.gradingUrl).href;
    const answer = await callInternal('The grading service', address, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(ANSWER_LIMIT_MS),
    });
    if (!answer.ok) {
      const status = String(answer.status);
      throw new PlatformFault(`The grading service refused a call, with status ${status}.`);
    }
    return parseComparisonResult(await answer.json());
  }
}
