[Goblet of Fire](../README.md) / [Design](design/design-document.md) / **Known limits**

# Known limits

**Use the verdict for the tested configs and workload.** A team can choose a config for speed or cost even when the evidence leaves the accuracy difference unresolved.

> [!IMPORTANT]
> **Check the denominator.** A run with 9/10 passes shows 8/9 on shared tasks if the comparison excludes one success. The [Runs overview](../apps/api/src/reports/runs.ts) shares tasks within each visible experiment. A selected pair shares tasks across those two runs. The [verdict](wiki/methods.md#read-a-verdict) uses eligible paired main tasks.

## When to withhold a conclusion

| Risk | What to do |
| --- | --- |
| Small samples | Fewer than ten eligible main tasks blocks a verdict. A narrow task family can still mislead above that threshold. [Check power](wiki/methods.md#choose-n) before adding repeats. |
| Contamination | Public solutions can appear in training data. Repeated tuning favors familiar tasks. Reserve fresh private tasks and remove near-duplicates. |
| Judge bias | Style, model family and embedded instructions can sway a judge. A valid quote can support a wrong conclusion. Audit disagreements against independent human labels. |
| Weak checks | Test valid alternatives and deliberate mistakes. Inspect the submitted work alongside the trial ending. A budget failure can hide correct output. |
| Missing results | Timeouts may favor one side. Compare both diagnosis views and inspect exclusions. Checks awaiting diagnosis count as failures by default. |
| Confounding | Vary one setting at a time. Shared memory makes order matter and blocks a verdict. A replay can encounter changed model weights, tools or network content. |

## Harness-specific limits

| Harness | What the trace can miss |
| --- | --- |
| [Hermes](../python/harnesses/hermes/adapter.py) | A memory load shows availability. Check whether the answer uses it. The adapter caps memory at 2,200 characters. |
| [OpenCode](../python/harnesses/opencode/README.md) | The CLI omits the generated system prompt. Tracking unfinished tools depends on the local session database. Native skills lack versions. |
| [Pi](../python/harnesses/pi/adapter.py) | Pi lacks native persistent memory. Instruction files in a shared trial home can still influence later sessions. |

## What was tried with a real model

On 28 December 2026, one Hermes setup trial passed against self-hosted Mistral 5 Nano. An uncalibrated judge accepted one suitable reply and rejected one invented reply. This checked the integration. The [recorded demo](../apps/api/demo/recording.json) uses scripted replies.

## Operational limits

Use one Docker host and one orchestrator. There is no SSO, second factor, automatic release gate or significance-based early stopping. A [spending pause](cost-estimate.md) lets active trials finish.
