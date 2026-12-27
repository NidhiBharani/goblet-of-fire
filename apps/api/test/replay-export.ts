import { configVersionSchema } from '../src/configs/config.schema.js';
import { startGradingService } from './services.js';
import {
  parseComparisonRequest,
  parseComparedTrial,
  parseComparisonResult,
} from '@goblet/contracts';
import { expect } from 'vitest';
import { z } from 'zod';

/** Rebuild the inputs from the trial rows in the download, in run order. */
export async function replayExport(body: unknown) {
  const file = z
    .object({
      countedAsFailures: z.unknown(),
      leftOut: z.unknown(),
      formatVersion: z.literal(1),
      seed: z.number(),
      request: z.unknown(),
      configs: z.array(configVersionSchema),
      trials: z.array(
        z.object({
          taskVersionId: z.string(),
          configVersionId: z.string(),
          compared: z.unknown(),
          agentCostUsd: z.number().nullable(),
          judgeCostUsd: z.number().nullable(),
          scores: z.array(z.unknown()),
        }),
      ),
    })
    .parse(body);
  const input = parseComparisonRequest(file.request);
  const service = await startGradingService();
  try {
    for (const awaiting_diagnosis of ['count_as_failures', 'leave_out'] as const) {
      const request = {
        ...input,
        seed: file.seed,
        awaiting_diagnosis,
        tasks: input.tasks.map(({ task, groups, main }) => {
          const trials = (id: string) =>
            file.trials
              .filter((t) => t.taskVersionId === task && t.configVersionId === id)
              .map((t) => parseComparedTrial(t.compared));
          return {
            task,
            groups,
            main,
            baseline: trials(input.baseline),
            configs: input.comparisons.map(({ config }) => ({ config, trials: trials(config) })),
          };
        }),
      };
      const replay = await fetch(service.url + '/compare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      expect(parseComparisonResult(await replay.json())).toEqual(
        awaiting_diagnosis === 'leave_out' ? file.leftOut : file.countedAsFailures,
      );
    }
  } finally {
    await service.stop();
  }
  return file;
}
