# Known limits

The observations below use real harnesses with the canned model. Scripted replies can verify the workflow but cannot measure model quality.

Start with a fresh dataset. [ADR-0016](adr/0016-compose-configs.md) explains why earlier records and links are not converted. A pinned model entry records declared limits and model identity. The proxy can still route an alias to different weights.

A matrix supports up to 1,000 cells, 10,000 planned comparisons and 20,000 trials. Sample size, follow-up planning and statistical calibration stop at 100 comparisons. Equivalent selections share runs within an experiment. A new experiment always incurs new trials.

## What can be inferred

- The [sample catalogue](prd/sample-tasks.md) has four focus tags with eight tasks each. Its 12 memory, four skill and 16 control tasks answer different questions. One focus tag alone and the skill subset each fall short of the ten main tasks needed for a verdict. Exclusions can take the memory subset below it. Repeating tasks reduces trial noise without broadening coverage. See the [method and simulated power](design/design-document.md#statistical-method-and-choice-of-n).
- The catalogue is part of the repository. A model may have encountered related questions or solutions. The platform cannot detect training contamination. Repeated selection against the same tasks can also reward luck. Use fresh held-out tasks before generalizing.
- Ten tasks involve a rubric. Hiding config identity and checking evidence quotes cannot eliminate style, family or instruction bias. Calibration checks a small labelled set. Its marks on one reply are correlated. A model change can invalidate eligibility. An in-family judge is a reported limitation and can still score.
- Shared memory makes trial order consequential and prevents a verdict. Outside access, provider changes and tools weaken repeatability. Multiple config differences prevent attributing an effect to any one setting. Missing outcomes can bias even a comparison that clears the stopping rules.
- A failed check that could not run counts against the config until excluded or diagnosed. Excluding it increases the unscored share. Rule labels and suggestions do not establish cause.

## Harness-specific limits

| Harness | Constraint |
| --- | --- |
| [Hermes](../python/harnesses/hermes/README.md) | A fresh library process starts each session. Memory loads at session start, with a 2,200-character seed limit for MEMORY.md. A load does not prove use. Bundled skills and local toolsets depend on release hooks. |
| [OpenCode](../python/harnesses/opencode/README.md) | Fresh conversations have no native persistent memory. The CLI omits the generated system prompt. Running tools depend on reading its local session database and native skills lack versions. The gateway enforces the step budget and temperature. |
| [Pi](../python/harnesses/pi/README.md) | Headless CLI with a tool allowlist and no native persistent memory tool. Files containing instructions can influence later sessions in the same home. They do not provide a comparable memory switch. |

## Coverage gaps against the [feature list](prd/features.md)

- **HAR-05/06, PLT-01** — Install restores an existing release. A new release needs a folder update and image build. The shipped harness folders include kit results. Run the adapter kit again when changing an adapter or release. New config selection requires installed releases with passing records. The [setup guide](../README.md#set-up) includes that preparation.
- **TSK-04, GRD-06** — Shipped versions carry “came with the platform” and their review mode. They have no fabricated reviewer approval. The initial calibration set has no human labels supplied. Plans needing a judge require an eligible one.
- **INS-05/06** — File comparisons can show only the evidence retained for a trial. Older omitted file bodies cannot recover their sizes or reasons.
- **PLT-10** — Archive hides an item and keeps its history. Delete can be refused even before a trial runs. A draft experiment can depend on a config and a published task set can depend on a task.
- **PLT-06** — Setup installs a [recorded demo](../apps/api/demo/recording.json). It replays a finished comparison with scripted replies. Its verdict describes the recording only. The demo is read-only and does not contribute to project spend.
- **PLT-04/05/07** — On `589fa8f` the setup and imported arithmetic trials both passed with House config. Model registration used the canned catalogue. The [adapter kit](../python/adapter_kit) passed all 125 selected cases for the README exercise, including the language split checks. Both copied Hermes releases passed 22 of 22 adapter cases. These checks cover a subset of the no-key suite.
- **Explicit exclusions** — No single sign-on or second factor (ACC-10), planned early stopping (RUN-10), automatic release gate (REP-05), production monitoring (REP-06) or multi-machine execution (PLT-08). The dispatcher assumes one orchestrator. Running trials can finish after a spending pause. See [cost and missing usage](cost-estimate.md).

## What was tried with a real model

On 28 December 2026 the platform ran against a self-hosted `mistral-5-nano` behind a live LiteLLM proxy, through the same screens and API. These are single observations. They show that the paths work and say nothing about the model's quality.

| Path | Observed |
| --- | --- |
| Sync and approval | The proxy's models were listed. Prices and setting support were entered by hand from the model's published pages. |
| Trial | One Hermes trial of the setup task passed in 3 min 41 s. |
| Judge | It passed a suitable reply and failed an invented one, with exact quotes, in about 5 s each. The judge was not calibrated. |
| AI task review | One review ended with usable findings after 2 min 12 s. A platform call stops at 245 s, so a slow model can fail on a long task. The review can be sent again. |
| Chat | Replies arrived in 12 to 15 s. |
| Cost | The proxy reported no cost, so the platform used the model entry's prices. |

## What remains unverified with real models

The rest of the evidence uses the canned model. OpenCode and Pi, the public API, web drafts, failure suggestions, judge calibration and agreement, caching, throttling and memory and skill behaviour are unverified with real models. Whether the proxy applies a thinking effort is unknown: a small probe was inconclusive because 3 of its 12 calls timed out. No priced model was used. There is no real memory comparison, measured cost, release recommendation or demonstration video here.
