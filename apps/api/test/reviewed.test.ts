import { expect, it } from 'vitest';
import { reviewed, versionLabel } from '../src/reviews/labels.js';

it.each([
  ['accepted', 'ai_and_human', true],
  ['replaced', 'ai_only', true],
  ['replaced', 'none', false],
  ['not_reviewed', 'none', false],
  ['in_review', 'human_only', false],
  ['draft', 'ai_and_human', false],
])('counts a version that is %s with mode %s as reviewed: %s', (state, mode, expected) => {
  const review = { state, mode, label: 'label', dismissed: [] };
  expect(reviewed(versionLabel('hand', mode, { state, review }))).toBe(expected);
});
