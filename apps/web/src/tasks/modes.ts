import { reviewModeSchema } from '@goblet/api/reviews';

export const modes = {
  ai_and_human: 'AI + human',
  ai_only: 'AI only',
  human_only: 'Human only',
  none: 'No review',
};
export const explanation = {
  ai_and_human: 'The AI reviews first, then a person decides.',
  ai_only: 'The AI checks the prompt and graders and accepts the task if it finds no issues.',
  human_only: 'A person checks the prompt and graders without AI input.',
  none: 'Used without review. Results are labelled “not reviewed”.',
};

export const modeChoices = reviewModeSchema.options.map((value) => ({
  value,
  name: modes[value],
}));
