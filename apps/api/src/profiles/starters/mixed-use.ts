export const mixedUse = {
  name: 'Mixed use',
  agent: 'Office assistant',
  instructions:
    'Organise office work using the supplied notes and files. Distinguish decisions from proposals and flag gaps.',
  memory: 'The office uses ISO dates and a 24-hour clock.',
  skill: `---
name: meeting-minutes
description: Turn meeting notes into the house minutes template.
---
Write minutes.md. Start with # Minutes, then a Markdown table with the columns | Decision | Owner | Date |. Include one row per decision in meeting order. Use YYYY-MM-DD for dates and TBD for missing information. Leave out proposals that were not accepted.
`,
};
