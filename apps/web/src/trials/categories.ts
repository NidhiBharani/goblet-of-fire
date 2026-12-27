import type { Category } from '@goblet/api/failures';
export const categoryNames: Record<Category, string> = {
  harness_crash: 'Harness crash',
  loop: 'Loop',
  limit_reached: 'Limit reached',
  invalid_tool_arguments: 'Invalid tool arguments',
  stopped_early: 'Stopped early',
  graders_disagree: 'Graders disagree',
  wrong_tool: 'Wrong tool',
  unknown: 'Unknown',
};
export const descriptions: Record<Category, string> = {
  harness_crash: 'Harness exited unexpectedly',
  loop: 'Same call and result three times',
  limit_reached: 'Out of steps, tokens or time',
  invalid_tool_arguments: 'Calls rejected by the tool',
  stopped_early: 'Most steps unused and required output missing',
  graders_disagree: 'Opposite results from graders',
  wrong_tool: 'Tool did not fit the task',
  unknown: 'No category identified',
};
