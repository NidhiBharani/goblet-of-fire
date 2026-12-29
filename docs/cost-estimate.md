# Cost of comparing memory on and off

**Actual real-model spend recorded for this work through 28 December 2026 is USD 0.** The later [real-model checks](known-limits.md#what-was-tried-with-a-real-model) used a self-hosted model with a price of zero. No real model was called for these deliverables and no real experiment or paid calibration is evidenced here. This is not a reconciliation of anyone's external proxy account. The [build allowance](agents/workflow.md) is a ceiling, not spend. Canned usage and cost fields are scripted test data.

## What the plan estimates

For each distinct selected config, [estimatePlan](../apps/api/src/experiments/estimate.ts) uses the same count T of trials. Let I and O be average input and output tokens per trial and S average seconds. Let P and Q be the plan's input and output USD per million tokens. A manual price for the pinned model entry version takes priority over a shared manual price. Otherwise the plan uses the catalog price of that exact version.

- T = main tasks × trials per main task + other tasks × trials per other task.
- Tokens = sum over configs of T × (I + O).
- USD = sum over configs of T × (I × P + O × Q) / 1,000,000.
- Seconds = sum over configs of T × S, divided by concurrent trials.

[Earlier trials](../apps/api/src/experiments/trial-averages.ts) in the same project contribute to the averages when the pinned model entry version, harness build and effective settings match after overrides. The estimate counts all attempts, excludes pilots and subtracts rate-limit waits. Trials need usable timing and usage. Otherwise the defaults are 50,000 input tokens, 10,000 output tokens and 71.25 seconds. These are planning assumptions from [#34](https://github.com/NidhiBharani/goblet-of-fire/issues/34). A missing price leaves the USD total unknown.

## Worked estimate, before running

Use one Hermes harness config and one OpenAI Luna model config. Vary only memory. Keep the [sample set](prd/sample-tasks.md) of 12 main memory tasks and 20 other tasks, with five trials each and concurrency four. Assume no earlier trials.

| Quantity | Calculation | Estimate |
| --- | --- | --- |
| Trials per config | 12 × 5 + 20 × 5 | 160 |
| Total trials | 2 × 160 | 320 |
| Input and output | 320 × 50,000 and 320 × 10,000 | 16 million in, 3.2 million out |
| Agent cost | (16,000,000 P + 3,200,000 Q) / 1,000,000 | 16 P + 3.2 Q USD |
| Elapsed time | 320 × 71.25 / 4 | 5,700 seconds or 95 minutes |

The plan adds a judge allowance for rubric tasks. Ten rubric tasks at five trials on two configs would require 100 markings if each reaches the judge once. [The marking estimate](../apps/api/src/judge/judge-choice.ts) allows 1,000 input and 500 output tokens per call. This adds 0.1 J + 0.05 K USD at judge input and output rates J and K per million. Budget separately for calibration, pilots, retries, reviews, suggestions and rescoring. New faults, queue contention and rate limits can increase duration or spend.

P, Q, J and K are open inputs. Obtain the prices for the actual upstream models from the proxy operator's dated rate card and record source and effective date before quoting dollars. No dated real price was supplied. Leave missing prices unknown and use a token cap if necessary.

## Controlling spend

[Actual spend](../apps/api/src/experiments/spend.ts) includes calls across attempts and linked judge and failure suggestion calls. It takes reported cost first, then token counts at plan prices. A budget refusal before forwarding costs nothing. Missing evidence makes the affected total unknown. Known usage still counts towards the cap. A pause stops new starts while active trials can finish, so leave headroom.

- **Reuse and caching.** Compare several configs with one baseline. Rescore stored replies after a scoring change. Check-only changes need no fresh model call. A provider may discount cached prompts. The estimator assumes no discount and the platform has no response cache for repeated trials.
- **Early stopping.** There is no significance-based early stopping. A spending pause protects the budget. Cancelling loses the verdict.
- **Sampling.** Choose tasks and counts before locking. Keeping five trials on the 12 main tasks and one on the other 20 halves this estimate to 160 trials. Evidence on the other tasks becomes less precise. Dropping main tasks can remove the verdict entirely. Use the [planner](design/design-document.md#statistical-method-and-choice-of-n) before trading precision for cost.
