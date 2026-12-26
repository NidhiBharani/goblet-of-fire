import { defineConfig } from 'vitest/config';

const wholePlatform = 'test/orchestrator.test.ts';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'api',
          include: ['test/**/*.test.ts'],
          exclude: [wholePlatform],
          hookTimeout: 120_000,
          testTimeout: 20_000,
          sequence: { groupOrder: 0 },
        },
      },
      {
        // It starts every service and real trials, so it has the machine to itself.
        test: {
          name: 'trials',
          include: [wholePlatform],
          hookTimeout: 400_000,
          testTimeout: 180_000,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
