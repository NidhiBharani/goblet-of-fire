import { expect, test } from 'vitest';
import { usagePerTrial } from '../src/reports/trace-cost.js';

const attempt = { id: 'a', calls: 3, recorded: 2, priced: 2, tokens: 120, usd: 0.015 };

test('averages the recorded usage across scored trials and retains coverage', () => {
  const second = { ...attempt, id: 'b', calls: 1, recorded: 1, priced: 1, tokens: 60, usd: 0.005 };
  expect(usagePerTrial([attempt, second])).toEqual({
    calls: 4,
    recorded: 3,
    priced: 3,
    tokens: 90,
    usd: 0.01,
  });
});

test('missing rates never turn into free calls and missing usage stays unknown', () => {
  expect(usagePerTrial([{ ...attempt, priced: 0, usd: 0 }])).toMatchObject({
    usd: null,
    tokens: 120,
  });
  expect(usagePerTrial([undefined])).toBeUndefined();
  expect(usagePerTrial([])).toBeUndefined();
});
