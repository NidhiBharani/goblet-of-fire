export const fileAnalysis = {
  name: 'File analysis',
  agent: 'File analyst',
  instructions:
    'Analyse the supplied files. Check units, missing values and duplicates. State which records support each conclusion.',
  memory: 'Keep original files intact. Use UTF-8 for new reports.',
  skill: `---
name: monthly-report
description: Prepare the monthly sales report from raw transactions.
---
Write report.csv with header month,orders,total. Group rows by calendar month in ascending YYYY-MM order. Count the orders and sum their amounts. Use two decimal places without currency symbols and finish each row with a newline.
`,
};
