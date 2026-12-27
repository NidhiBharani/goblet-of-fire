# Known limits

This inventory covers the code integrated through `abc75e6` on build/v1. It distinguishes code present from behaviour observed. The development check excludes tests, so the examples and browser journeys still need a running-platform walk.

## What can be inferred

- The [sample catalogue](prd/sample-tasks.md) has four agents with eight tasks each. Its 12 memory, four skill and 16 control tasks answer different questions. Neither one agent alone nor the skill subset reaches the ten-main-task floor. Exclusions can take the memory subset below it. Repeating tasks reduces trial noise without broadening coverage. See the [method and simulated power](design/design-document.md#statistical-method-and-choice-of-n).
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

- **RUN-02** — [Memory impact and Skill impact](../apps/api/src/experiments/presets.ts) still return setup instructions. Their pair definitions lack a comparison field. Choose the versions and main tasks by hand. Harness comparison also needs a compatible pair. A forced settings change can introduce another difference.
- **HAR-05/06, PLT-01** — Install restores an existing release. A new release needs a folder update and image build. This checkout has no generated kit results. New config selection requires installed releases with passing records. The [setup guide](../README.md#set-up) includes that preparation.
- **TSK-04, GRD-06** — Shipped versions carry “came with the platform” and their review mode. They have no fabricated reviewer approval. The initial calibration set has no human labels supplied. Plans needing a judge require an eligible one.
- **INS-05/06, TSK-06, GRD-07, REP-04/07 and diagnosis suggestions** — Backend support for changed files, side-by-side trials, low-signal tasks, additional calibration replies, dashboard figures, decisions and history-based suggestions has landed. The corresponding insight screens are outside this snapshot. Older omitted file bodies cannot recover their sizes or reasons.
- **ACC-07/08/09, PLT-09/10** — Custom roles, personal notification choices, the activity log and archive/delete workflows are outside this snapshot. Existing Setup covers dependencies including PostgreSQL, Redis, grading and the proxy link. It lacks the complete worker and storage checklist.
- **PLT-06** — No recorded demo experiment is available. The sample tasks and canned scripts do not supply a finished experiment.
- **PLT-04/05/07** — The full no-key gate, language split tests and live walkthroughs of all four guides await the testing phase. Source review cannot establish their runtime results.
- **Explicit exclusions** — No single sign-on or second factor (ACC-10), planned early stopping (RUN-10), automatic release gate (REP-05), production monitoring (REP-06) or multi-machine execution (PLT-08). The dispatcher assumes one orchestrator. Running trials can finish after a spending pause. See [cost and missing usage](cost-estimate.md).

## What remains unverified with real models

No real proxy link was exercised for these documents. The canned model supplies scripted responses only. This leaves discovery, permissions, alias stability, prices, caching, usage and throttling unverified on a live proxy. It also leaves actual settings support, tool calls, memory and skill behaviour across releases, web drafts, AI reviews, judge agreement, rubric scores, failure suggestions, live chat and API behaviour unverified with real models. There is no real memory comparison, measured cost, release recommendation or demonstration video here.
