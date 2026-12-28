import { defineConfig } from 'vitest/config';

const wholePlatform = [
  'test/trial-api.test.ts',
  'test/record-demo.test.ts',
  'test/samples.test.ts',
  'test/task-validation.test.ts',
  'test/judge.test.ts',
  'test/reviews.test.ts',
  'test/chat.test.ts',
  'test/orchestrator.test.ts',
  'test/trial-recovery.test.ts',
  'test/network-policies.test.ts',
  'test/model-calls.test.ts',
  'test/experiment-run.test.ts',
  'test/run-calibration.test.ts',
  'test/run-control.test.ts',
  'test/run-budget.test.ts',
  'test/run-provider.test.ts',
  'test/run-memory.test.ts',
  'test/experiment-results.test.ts',
  'test/report-history.test.ts',
  'test/report-sharing.test.ts',
  'test/report-decisions.test.ts',
  'test/result-grid.test.ts',
  'test/result-figures.test.ts',
  'test/result-corrections.test.ts',
  'test/failure-diagnosis.test.ts',
  'test/interrupted.test.ts',
];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          setupFiles: process.env['GOF_TIMES'] ? ['./test/test-hooks.ts'] : [],
          name: 'api',
          include: ['test/**/*.test.ts'],
          exclude: wholePlatform,
          hookTimeout: 120_000,
          testTimeout: 20_000,
          sequence: { groupOrder: 0 },
        },
      },
      {
        // Each starts every service and real trials, so each has the machine to itself.
        test: {
          setupFiles: process.env['GOF_TIMES'] ? ['./test/test-hooks.ts'] : [],
          name: 'trials',
          include: [...wholePlatform, '../../python/harnesses/*/tests/*.test.ts'],
          fileParallelism: false,
          hookTimeout: 400_000,
          testTimeout: 180_000,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
