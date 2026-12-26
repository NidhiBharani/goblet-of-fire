# Run size

Exported from Agent-Evals-PRD.xlsx. The workbook is the source; do not edit here.

| Run size |  |  |
|---|---|---|
| An approximation for planning. Change the blue numbers. |  |  |
| Input | Value | Meaning |
| Main tasks | 32 | For the memory comparison, use its 12 memory tasks. |
| Trials per task (N) | 5 |  |
| Configs | 4 | The baseline, memory off, OpenCode and Mistral. |
| Comparisons with the baseline | 3 | More comparisons raise the bar for each one. |
| Pass rate before | 0.95 |  |
| Pass rate after | 0.99 |  |
| Variation of the change between tasks | 0.2 | Assumed. |
| Result | Value | Meaning |
| Trials to run | 640 | Tasks x trials x configs, before retries. |
| Difference in points | 0.04 |  |
| Failures before, per failure after | 5 | The same gap seen as failures. |
| Interval around the measured difference (plus or minus) | 0.0960206765224006 | At the strictest step of the Holm method, which is the Bonferroni level. Later steps are less strict, so this errs on the safe side. |
| Difference detectable at this size | No | Yes means found at least 80% of the time. |
| Tasks required | 337 | At the same number of trials per task. |
| Tasks required with twice the trials | 299 | Extra trials save few tasks. |
| Tasks required if the change is spread more evenly | 141 | Half the variation entered above. |
| Largest hidden difference if no task differs | 0.09375 | Shrinks only with more tasks. |
| Simulated power of the memory comparison, 1,500 runs each |  |  |
| Design | Verdict found | Simulated change |
| 6 memory tasks | 0.18 | Memory lifts its tasks from 20% to 80%. |
| 12 memory tasks | 1 | The same change. |
| 12 memory tasks, smaller effect | 0.91 | From 40% to 80%. |
| 12 memory tasks, modest effect | 0.45 | From 50% to 75%. |
| 12 memory tasks, no effect | 0.01 | How often it would wrongly claim a difference. |
