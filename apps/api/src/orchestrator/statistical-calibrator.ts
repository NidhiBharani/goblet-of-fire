import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import {
  parseStatisticalCalibrationRequest,
  parseStatisticalCalibrationResult,
  type StatisticalCalibrationResult,
} from '@goblet/contracts';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import type { Prisma } from '../generated/prisma/client.js';
import { SETTINGS, type Settings } from '../settings.js';
import { callInternal, PlatformFault, postForLong } from './internal-call.js';

const LOOK_EVERY_MS = 1_000;
const WAIT_WHILE_NOT_REACHABLE_MS = 5_000;
/** After one that failed on the way, which is a lot of work to begin again. */
const WAIT_AFTER_FAILURE_MS = 60_000;
/** Minutes are usual for a large design on a small machine. */
const ANSWER_LIMIT_MS = 4 * 3_600_000;

const unfinished = {
  state: { in: ['waiting', 'not_reachable'] },
} satisfies Prisma.StatisticalCalibrationWhereInput;

/**
 * Has the grading service work out the statistical calibration of every locked experiment, one at a
 * time and apart from the trials, so no trial waits for it. What is still to do it reads from the
 * database, as the dispatcher does (ADR-0014), so nothing is lost with an orchestrator.
 */
@Injectable()
export class StatisticalCalibrator implements OnApplicationBootstrap {
  private readonly logger = new Logger(StatisticalCalibrator.name);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  onApplicationBootstrap(): void {
    void this.workForEver();
  }

  private async workForEver(): Promise<never> {
    for (;;) {
      let wait = WAIT_WHILE_NOT_REACHABLE_MS;
      try {
        wait = await this.workOutWaiting();
      } catch (error) {
        // PostgreSQL is away.
        this.logger.warn(`Cannot look for calibrations, and tries again soon: ${String(error)}`);
      }
      await setTimeout(wait);
    }
  }

  /** Works out all that wait now. It returns how long to wait before the next look. */
  private async workOutWaiting(): Promise<number> {
    const waiting = await this.database.statisticalCalibration.findMany({
      where: unfinished,
      orderBy: [{ experiment: { lockedAt: 'asc' } }, { experimentId: 'asc' }],
    });
    if (waiting.length === 0) return LOOK_EVERY_MS;
    // Asked first, as this answers at once and a calibration takes long.
    const reachable = await this.isReachable();
    await this.database.statisticalCalibration.updateMany({
      where: unfinished,
      data: { state: reachable ? 'waiting' : 'not_reachable' },
    });
    if (!reachable) return WAIT_WHILE_NOT_REACHABLE_MS;

    let wait = LOOK_EVERY_MS;
    for (const { experimentId, request } of waiting) {
      const result = await this.ask(request);
      if (!result) wait = WAIT_AFTER_FAILURE_MS;
      await this.database.statisticalCalibration.updateMany({
        // One that is there never changes.
        where: { experimentId, ...unfinished },
        data: result
          ? { state: 'worked_out', result: toJson(result), workedOutAt: new Date() }
          : { state: 'not_reachable' },
      });
    }
    return wait;
  }

  private async isReachable(): Promise<boolean> {
    const address = new URL('/health', this.settings.gradingUrl).href;
    try {
      return (await callInternal('The grading service', address, { method: 'GET' })).ok;
    } catch (error) {
      if (!(error instanceof PlatformFault)) throw error;
      this.logger.warn(error.message);
      return false;
    }
  }

  /** Nothing when the grading service gives no calibration. */
  private async ask(design: unknown): Promise<StatisticalCalibrationResult | undefined> {
    const address = new URL('/statistical-calibration', this.settings.gradingUrl).href;
    const request = parseStatisticalCalibrationRequest(design);
    try {
      const answer = await postForLong('The grading service', address, request, ANSWER_LIMIT_MS);
      return parseStatisticalCalibrationResult(answer);
    } catch (error) {
      this.logger.warn(`A statistical calibration failed, and is tried again: ${String(error)}`);
      return undefined;
    }
  }
}
