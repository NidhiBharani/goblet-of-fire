[Goblet of Fire](../README.md) / [Design](design/design-document.md) / **Cost**

# Estimate and check spend

**Use the plan to budget, the run to compare agents and the spend report to account for retries.**

| View | What it counts |
| --- | --- |
| [Plan](../apps/api/src/experiments/estimate.ts) | Trials × average usage per distinct config, plus a built-in judge allowance of 1,000 input and 500 output tokens per rubric call. |
| [Run figures](../apps/api/src/reports/trace-cost.ts) | Agent calls on final attempts of included trials. Retrospective rates fill display gaps only. Check the number of priced calls. |
| [Experiment spend](../apps/api/src/experiments/spend.ts) | All attempts plus linked judge and failure-suggestion calls. Missing charges leave the total unknown. Known usage still counts toward the cap. |

## Pricing a call

[Reported cost takes precedence](../apps/api/src/experiments/priced-calls.ts). Otherwise use plan or pinned model rates in USD per million tokens. Cached input is part of total input. If cache usage or its rate is unavailable, use the regular input rate.

```text
USD = (uncached input × input rate + cached input × cache rate + output × output rate) / 1,000,000
```

<details>
<summary>Worked estimate · Memory on versus off</summary>

Use 12 memory tasks and 20 other tasks, five trials each, two configs and four concurrent trials. Without [matching earlier trials](../apps/api/src/experiments/trial-averages.ts), the defaults are 50,000 input tokens, 10,000 output tokens and 71.25 seconds per trial.

| Measure | Estimate before retries |
| --- | ---: |
| Trials | 32 × 5 × 2 = 320 |
| Agent tokens | 16 million input + 3.2 million output |
| Agent cost, USD | 16 × input rate + 3.2 × output rate |
| Elapsed time | 320 × 71.25 / 4 = 95 minutes |

Keeping five trials on memory tasks and one on the others halves the workload to 160 trials. The other tasks lose precision. Check [sample size](wiki/methods.md#choose-n) before locking.

</details>

Leave headroom for retries and active trials. A pause stops new starts. Cancellation forfeits the verdict.
