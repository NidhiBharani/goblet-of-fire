[Goblet of Fire](../../README.md) / [Design](../design/design-document.md) / **Grading and statistics**

# Grading and statistical method

**Each trial contributes one result. Each main task gets one vote.** Retries, extra steps and repeated trials add evidence about the same task.

## Grade a trial

| Grader | Pass condition |
| --- | --- |
| [Checks](../../eval/grading/src/grading/checks.py) | The answer, file changes or JSON values satisfy the task's tests. |
| [Hidden tests](../../apps/api/src/orchestrator/trial-grader.ts) | The command exits successfully in a fresh offline container with the reconstructed workspace. |
| [Rubric](../../eval/grading/src/grading/judge.py) | The judge scores each criterion with a reason and a verified quote from the reply or changed files. Required criteria and the weighted pass mark apply. |

**All must pass** requires every check and the rubric to pass. **Weighted** uses the [combined score](../../eval/grading/src/grading/scoring.py) and enforces required items. A check that cannot run blocks a pass. A judge fault normally leaves the trial unscored.

## Validate a grader

- [Task validation](../../apps/api/src/orchestrator/task-work.ts) requires a passing reference and a failing untouched workspace. For rubrics, every good example must pass and every bad example must fail. Example from the [demo](../design/design-document.md#read-a-failed-trial) · the grader rejects 41 when the prompt requires 42.
- [Built-in judges](../../apps/api/src/judge/judge-choice.ts) need ≥80% agreement with human marks and must reject every known bad reply. The [starter set](../../apps/api/src/judge/replies.ts) covers 30 replies, ten questions and five criteria per reply. Cohen's κ and its 95% interval describe agreement. [External Oracle](../adr/0020-one-oracle-for-review-and-grading.md) marks undergo quote checks without certified calibration.

## Choose N

**Start at [five trials per task per config](../../apps/api/src/experiments/plan.ts), then prioritize distinct tasks.** In this example, doubling N costs 640 more trials and reduces the simulated requirement by only 19 tasks. Neither design has enough tasks to detect a four-point gain reliably.

![Doubling N raises trials from 640 to 1,280. Estimated main tasks for 80% power fall from 266 to 247.](../assets/sample-size.svg)

<details>
<summary>Reproduce the estimates with the sample-size planner</summary>

The [planner](../../eval/grading/src/grading/planner.py) simulates 1,500 experiments per candidate size (10–2,000 tasks), targeting 80% detection in the correct direction at the strictest Holm threshold. These [inputs](../../eval/grading/tests/test_sample_size.py) use 32 main tasks, four configs, three comparisons, 95% confidence and 0.20 variation between tasks.

| N | Trials | Approximate half-width | Tasks by simulation | Tasks by normal approximation |
| ---: | ---: | ---: | ---: | ---: |
| 5 | 640 | 9.60 points | 266 | 337 |
| 10 | 1,280 | 9.05 points | 247 | 299 |

```sh
uv run --directory eval --frozen python - <<'PY'
from contracts import SampleSizeRequest
from grading.planner import plan

for n in (5, 10):
    result = plan(SampleSizeRequest(
        tasks=32, trials=n, configs=4, comparisons=3,
        baseline_pass_rate=0.95, expected_pass_rate=0.99,
        variation=0.2, level=0.95, seed=2208,
    ))
    approx = result.approximation
    print(n, result.trials_to_run, f"{100 * approx.interval_half_width:.2f}",
          result.simulated.tasks_required, approx.tasks_required)
PY
```

</details>

## Read a verdict

1. **Pair tasks.** Keep tasks with more than half the trials scored on each side. Average the main tasks' differences in pass rate, compared minus reference.
2. **Test the difference.** The two-sided [permutation test](../../eval/grading/src/grading/permutation.py) flips task signs, enumerating every arrangement through 20 tasks and sampling 10,000 above that. Holm correction covers all planned pairs. Groups have figures and no verdict.
3. **Read the interval.** Bootstrap paired tasks and their scored trials 10,000 times. Confidence is 1 − α/*m*, with *m* comparisons remaining at the Holm step. All-zero differences use ±min(1, 3 / task count).

| [Verdict](../../eval/grading/src/grading/comparison.py), in priority order | Meaning |
| --- | --- |
| **No verdict** | Fewer than ten paired main tasks, cancellation, shared memory, unplanned comparison, excess unscored trials (over 5% by default), or a verdict that changes when missing trials count as failures. |
| **Same** | The interval lies strictly inside the preselected equivalence margin. |
| **Better / Worse** | The adjusted p-value falls below α (default 0.05). The sign sets direction. |
| **Inconclusive** | The evidence leaves meaningful differences unresolved. |

## Reproduce the checks

```sh
uv run --directory eval --frozen pytest grading/tests -q
```

[Grading tests](../../eval/grading/tests/test_grade.py) · [Judge validation](../../eval/grading/tests/test_judge.py) · [Simulated verdicts](../../eval/grading/tests/test_statistical_calibration.py) · [Known limits →](../known-limits.md)
