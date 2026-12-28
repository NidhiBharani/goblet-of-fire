import { expect, test } from 'vitest';
import { judgeFault } from '../src/orchestrator/trial-grader.js';

test('a judge fault cannot erase a budget failure during scoring or rescoring', () => {
  const timeoutReason: unknown = expect.stringMatching(/^Time limit.*judge/);
  expect(judgeFault({ ending: 'failed_out_of_budget', reason: 'Time limit.' })).toMatchObject({
    ending: 'failed_out_of_budget',
    reason: timeoutReason,
  });
  expect(judgeFault({ ending: null, reason: null }).ending).toBe('not_scored_judge_fault');
});
