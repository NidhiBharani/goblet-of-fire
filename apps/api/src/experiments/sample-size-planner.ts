import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { parseSampleSizeResult, type SampleSizeRequest } from '@goblet/contracts';
import { callInternal, PlatformFault } from '../orchestrator/internal-call.js';
import { SETTINGS, type Settings } from '../settings.js';
import type { PlannedSize, SampleSize } from './sample-size.schema.js';

/** The Run size sheet's own assumption (docs/prd/run-size.md). */
const VARIATION_BETWEEN_TASKS = 0.2;
/** The default of the Settings sheet. */
const CONFIDENCE_LEVEL = 0.95;
/** Always the same, so that the same plan gets the same answer. The number itself means nothing. */
const SEED = 2208;

/** Has the grading service say how many main tasks it takes to tell two pass rates apart. */
@Injectable()
export class SampleSizePlanner {
  private readonly logger = new Logger(SampleSizePlanner.name);

  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  async plan(size: PlannedSize): Promise<SampleSize> {
    // Until a config is chosen, the plan is read as having the one it needs at least.
    const compared = Math.max(size.comparedConfigs, 1);
    const request: SampleSizeRequest = {
      tasks: size.mainTasks,
      trials: size.trials,
      configs: compared + 1,
      comparisons: Math.max(compared, size.plannedComparisons ?? 0),
      baseline_pass_rate: size.baselinePassRate,
      expected_pass_rate: size.expectedPassRate,
      variation: VARIATION_BETWEEN_TASKS,
      level: CONFIDENCE_LEVEL,
      seed: SEED,
    };
    const answer = await this.ask(request);
    return { request, result: parseSampleSizeResult(await answer.json()) };
  }

  private async ask(request: SampleSizeRequest): Promise<Response> {
    const address = new URL('/sample-size', this.settings.gradingUrl).href;
    try {
      const answer = await callInternal('The grading service', address, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      if (answer.ok) return answer;
      throw new Error(`The grading service refused a call, with status ${String(answer.status)}.`);
    } catch (error) {
      if (!(error instanceof PlatformFault)) throw error;
      this.logger.warn(error.message);
      throw new ServiceUnavailableException({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        message:
          'The grading service, which works out the sample size, is not reachable. The rest of the plan can still be changed and saved.',
        notReachable: 'grading-service',
      });
    }
  }
}
