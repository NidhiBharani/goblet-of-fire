[Wiki](../README.md) / [Build workflow](workflow.md) / **Milestone 2**

# Milestone 2 coverage for #52

Historical coverage plan for [issue #20](https://github.com/NidhiBharani/goblet-of-fire/issues/20). These notes predate execution and the running walkthrough. See the [assertion map](test-splits.md) for later splits.

[Browser tests](../../e2e/tests/) · [API tests](../../apps/api/test/) · [Grading tests](../../python/grading/tests/)

<details>
<summary>RUN · Experiment setup, queue and limits</summary>

| Feature | Test and evidence |
| --- | --- |
| RUN-01 Experiment setup | `engineer-journey.spec.ts` runs the model comparison from a draft. `start-experiment.test.ts` checks the timestamp, immutable plan and identical tasks and trial counts. |
| RUN-02 Preset comparisons | `presets.test.ts` combines two presets, counts the baseline once, selects memory tasks and checks the harness warning. `experiment-presets.spec.ts` checks missing prerequisites. |
| RUN-05 Rate-limited queue | `experiment-run.test.ts` checks turns, parallel limits and other models starting during a wait. `start-experiment.test.ts` checks shuffled rounds. |
| RUN-06 Failure attribution | `experiment-run.test.ts` distinguishes attempts from results. `experiment-results.test.ts` checks No verdict above the maximum unscored share. |
| RUN-07 Retry and resume | `interrupted.test.ts` kills the orchestrator and loses one container, then checks every result and the one extra attempt. |
| RUN-08 Cost preview and spending cap | `experiment-plan.spec.ts` checks the arithmetic. `experiment-run.spec.ts` pauses at the cap and raises it to finish. |
| RUN-11 Container limits | `orchestrator.test.ts` checks the container and gateway-only access. `network-policies.test.ts` checks isolation and allowed domains. `execution-settings.test.ts` checks locked terms. |
| RUN-12 Experiment list and duplication | `experiment-plan.spec.ts` combines search, status and owner, clears empty results and checks counts. `experiments-copy.spec.ts` opens the new draft. `experiment-run.test.ts` checks results and hypothesis are absent. |
| RUN-15 Experiment settings | `experiment-settings.spec.ts` resets a changed value. `experiments.test.ts` checks isolation and every override. `experiment-results.spec.ts` checks the analysis conditions. |
| RUN-16 Experiment limits | `experiment-settings.spec.ts` sets 29 minutes and refuses 31 with Mara's name. `execution-settings.test.ts` checks drafts and running experiments after a reduction. |
| RUN-17 Several agents | `start-experiment.test.ts` requires ten main tasks per planned agent. `experiment-results.test.ts` checks a planned agent verdict beside both agents. |

</details>

<details>
<summary>CFG · Config changes</summary>

| Feature | Test and evidence |
| --- | --- |
| CFG-09 Config changes | `experiment-settings.spec.ts` checks offered values, immediate differences and the new version. `experiments.test.ts` checks a change adds no model entry. |

</details>

<details>
<summary>CMP · Comparison, statistics and validity</summary>

| Feature | Test and evidence |
| --- | --- |
| CMP-01 Verdict | `test_compare.py` checks 95% against 99%, the largest hidden gap and Same. `engineer-journey.spec.ts` follows Better to its evidence. |
| CMP-02 Paired interval and test | `test_compare.py` checks the hand-worked Inconclusive case, unchanged p-value with more trials and both resampling levels. `experiment-results.spec.ts` checks the method text. |
| CMP-03 Per-task differences | `experiment-results.spec.ts` checks sorted main tasks and opens a trial. `test_compare.py` checks the other tasks as one line. |
| CMP-04 Single-axis comparison | `experiment-results.spec.ts` checks the axis, constants and an exploratory pair without a verdict. |
| CMP-05 Cost, latency and tokens | `test_secondary_figures.py` checks intervals. `experiment-results.test.ts` checks time without rate-limit waits, cost per pass and separate spend. |
| CMP-06 Sample size planner | `test_sample_size.py` checks simulated designs. `sample-size.test.ts` checks comparison count and the saved answer, trial count and reason. |
| CMP-07 Multiple-comparison correction | `test_compare.py` checks Holm and matching interval levels. `start-experiment.test.ts` checks comparison count at lock. `experiment-results.spec.ts` checks corrected p-values. |
| CMP-08 Statistical calibration | `test_statistical_calibration.py` checks false verdicts including high pass rates, power and interval coverage. `statistical-calibration.spec.ts` reads the experiment's design. |
| CMP-09 Results by agent | `experiment-results.spec.ts` switches measures and rows. `test_compare.py` checks variation across agents and group verdicts. |
| CMP-10 Analysis settings | `experiments.test.ts` checks looser settings as limitations. `start-experiment.test.ts` checks the lock. `experiment-results.spec.ts` checks the limitations beside the verdict. |

</details>

<details>
<summary>REP · Cost and reporting</summary>

| Feature | Test and evidence |
| --- | --- |
| REP-03 Estimated and actual cost | `model-calls.test.ts` matches calls to trace events. `experiment-results.test.ts` checks locked prices, retries and incomplete spend. `experiment-results.spec.ts` compares estimate and actual by purpose. |

</details>

<details>
<summary>PLT · Persistence and reruns</summary>

| Feature | Test and evidence |
| --- | --- |
| PLT-02 Persistent results | `interrupted.test.ts` compares the complete API answers in `KEPT` after restart and rebuild, including two different verdicts for the same comparison. |
| PLT-03 Reproducible reruns | `experiment-run.spec.ts` requires acceptance of a changed limit and follows both links. `experiment-results.test.ts` repeats with a fresh seed. |

</details>

## Storyboard review

<details>
<summary>Seven screens compared against the source</summary>

The screen helper checks titles, state text and flat styling. Compare layout and state cues against [the storyboard](../design/storyboard/).

| Screen | Differences from the storyboard |
| --- | --- |
| Experiments | `Experiments.dc.html` shows a Runs switch. The list here has an inline name field, a separate status column and the awaiting-diagnosis filter. |
| Plan | `Plan.dc.html` shows a grid builder. The draft uses individual config and task selectors. Unavailable presets explain their prerequisites. |
| Settings | `Tune.dc.html` shows Apply settings. Plan and Settings share Save draft. |
| Run | `Run.dc.html` includes live per-task progress. This milestone shows totals, events, controls and budget on refresh. |
| Results | `Verdict.dc.html` shows a plotted interval. Results give numerical intervals, raw and corrected p-values, and the diagnosis choice shared with expanded trials and exploratory pairs. |
| Validity | `Trust.dc.html` includes settings and judge checks. This milestone covers statistical calibration and reproducing a run. |
| Project settings | `Project.dc.html` includes project defaults, budget and review policy. Experiment limits apply across projects and identify the admin who set each value. |

</details>

Later work covers full memory and skill presets, judge selection and grading, additional spend purposes, saved setups and reports.
