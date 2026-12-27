import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { endedStates, readComparisonRequest } from '../experiments/comparison-request.js';
import { SETTINGS, type Settings } from '../settings.js';
import { workOutResults } from '../experiments/work-out-results.js';

const LOOK_EVERY_MS = 1_000;
/** The wait after the results of an experiment could not be worked out. */
const TRY_AGAIN_MS = 5_000;

/**
 * Has the grading service compare the configs of each completed or cancelled experiment, and stores its answers.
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
        where: { state: { in: endedStates }, results: null },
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
      const pending = await this.database.$queryRaw<
        { experimentId: string; diagnosisId: string; at: Date; scoreNumber: number }[]
      >`
 SELECT r."experimentId",d.id AS "diagnosisId",d.at,COALESCE(s.number,1) AS "scoreNumber"
 FROM "Diagnosis" d JOIN "Trial" t ON t.id=d."trialId"
 JOIN "Run" r ON r.id=t."runId" JOIN "ExperimentResults" e ON e."experimentId"=r."experimentId"
 LEFT JOIN "ScoreVersion" s ON s."experimentId"=r."experimentId" AND s.official
 WHERE d."afterCompletion" AND NOT EXISTS(SELECT FROM "RevisedResults" rr WHERE rr."diagnosisId"=d.id AND rr."scoreNumber"=COALESCE(s.number,1))
 ORDER BY d.at,d.id LIMIT 25`;
      for (const { experimentId, diagnosisId, scoreNumber, at } of pending) {
        const version = await this.database.scoreVersion.findUnique({
          where: { experimentId_number: { experimentId, number: scoreNumber } },
        });
        const request = await readComparisonRequest(
          this.database,
          experimentId,
          undefined,
          version ?? undefined,
          at,
        );
        const results = await workOutResults(this.settings.gradingUrl, request);
        await this.database.revisedResults.create({
          data: {
            experimentId,
            diagnosisId,
            scoreNumber,
            results: toJson({
              ...results,
              request: { ...request, awaiting_diagnosis: 'count_as_failures' },
            }),
          },
        });
      }
    } catch (error) {
      allDone = false;
      this.logger.warn(`Cannot look for completed experiments: ${String(error)}`);
    }
    return allDone;
  }

  /** Both forms are stored together, so that no view has to work one out (ADR-0011). */
  private async workOut(experimentId: string): Promise<void> {
    const request = await readComparisonRequest(
      this.database,
      experimentId,
      undefined,
      undefined,
      true,
    );
    const { awaitingDiagnosis, countedAsFailures, leftOut } = await workOutResults(
      this.settings.gradingUrl,
      request,
    );
    await this.database.experimentResults.create({
      data: {
        experimentId,
        request: toJson({ ...request, awaiting_diagnosis: 'count_as_failures' }),
        awaitingDiagnosis,
        countedAsFailures: toJson(countedAsFailures),
        leftOut: toJson(leftOut),
      },
    });
  }
}
