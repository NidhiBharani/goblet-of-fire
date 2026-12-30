[Wiki](../README.md) / **Design** · [Schema](../wiki/schema.md) · [Adapters](../wiki/extend.md) · [Methods](../wiki/methods.md) · [Limits](../known-limits.md)

# What changed the outcome?

**Change one setting. Compare the same tasks. Keep every attempt.** If both the model and harness change, the experiment measures the pair. It cannot attribute the gain to either component.

## Architecture

[![A locked plan creates trials in PostgreSQL. The orchestrator dispatches them through Redis, isolates the runner, collects model evidence and saves the grade.](../assets/trial-architecture.svg)](../assets/trial-architecture.svg)

| Boundary | Design choice | Failure it contains |
| --- | --- | --- |
| [Vue → NestJS](../../compose.yaml) | The API locks the task versions, effective settings, comparison pairs and shuffle seed together. | An edit after launch cannot silently change the question. |
| [PostgreSQL → BullMQ](../../apps/api/src/orchestrator/dispatcher.ts) | PostgreSQL holds trial order. Redis carries job IDs. | The [worker](../../apps/api/src/orchestrator/trial-worker.ts) can recover unfinished trials after a restart. |
| [Runner → gateway](../../apps/gateway/src/model-calls.ts) | One scoped token per attempt. The gateway owns upstream credentials, budgets and call records. | The harness cannot grant itself a larger budget. |
| [Evidence → grader](../../apps/api/src/orchestrator/trial-grader.ts) | Score saved output outside the agent process. | Grading can retry without sampling another answer. |

## Adapter interfaces

| Interface | Input → output | Invariant |
| --- | --- | --- |
| [Harness process](../wiki/process.md) | `TrialSpec` → ordered events + `TrialOutput` | Report the installed build. Keep checks and reference answers outside the runner. |
| [Model](../wiki/extend.md#model-adapter-interface) | Chat Completions → JSON or stream + usage | Apply the pinned settings. Preserve the real model, call ending and unknown usage. |

[JSON Schema](../../packages/contracts/schema/contracts.schema.json) generates both TypeScript and Python bindings. The [executable interface](../wiki/process.md) accepts any implementation language.

## What persists

| Unit | Meaning | Why it matters |
| --- | --- | --- |
| Task version | Steps, sessions, files, checks and rubric | Editing a draft leaves the published task set intact. |
| Config version | Resolved model and harness versions plus overrides | Equivalent matrix cells share one run. |
| Experiment → run | One locked plan → one run per distinct config | Comparisons can reuse a baseline without paying twice. |
| Trial → attempt | One task repetition → one or more executions | Retry costs accumulate. Only the final attempt determines the original outcome. |
| Trace → model call | Ordered events keyed by attempt and position | Reconcile answers, tools, tokens and charges at the same event. |
| Score → report | Versioned scoring and published findings | A rescore or a Keep decision leaves the original comparison inspectable. |

[Full schema and cardinalities](../wiki/schema.md) · [Snapshot resolution](../../apps/api/src/configs/resolve-config.ts) · [Scoring history](../../apps/api/src/judge/score-versions.ts)

## Isolation and reproduction

```mermaid
flowchart LR
    A[Planned trial] --> B[Fresh container]
    B -->|Output| C[Saved evidence]
    C --> D[Grade]
    D -->|Grader retry| C
    B -->|Eligible infrastructure fault| E{Retries left?}
    E -->|Yes| B
    E -->|No| F[Unscored]
    B -->|Agent failure| G[Failed]
```

- **Attempt boundary.** [Docker](../../apps/api/src/orchestrator/trial-containers.ts) gives each attempt an internal network, read-only root, writable home and workspace, and resource limits. Hidden tests use a separate offline container. Internet access requires an [egress policy](../adr/0007-network-policy-per-trial.md).
- **Session boundary.** A new conversation can still see files. Reset the workspace when testing recall. Shared memory carries state between trials and disqualifies a verdict.
- **Replay boundary.** The [seed](../../apps/api/src/experiments/run-order.ts) reproduces scheduling order and analysis on saved observations. **Rescore** reuses output. **Repeat** checks the pinned versions and draws a fresh seed. Provider weights and external tools can drift.

## Read a failed trial

![The recorded trial returned 41. The grader expected 42. The timeline shows the call and reply.](../assets/demo-trace.png)

The scripted agent returned **41** for **12 + 9 + 21**. The check expected **42**. The trace establishes a wrong answer. It gives no evidence that memory caused it.

## Graders and validation

| Evidence | Validation gate |
| --- | --- |
| Exact answer, file diff or hidden tests | The reference must pass and the untouched workspace must fail. [Worked counterexample](../wiki/methods.md#validate-a-grader) |
| Rubric | Require reasons and verifiable quotes. The built-in judge needs ≥80% agreement over 150 human marks and must reject all ten known-bad replies. [Oracle path](oracle-and-rubrics.md) |

The demo tests the scoring workflow. It supplies no human calibration result.

## Statistical method and choice of N

**Five repeats per task** is the default. For a 95% → 99% target, doubling repeats from five to ten doubles the trial count while the planner’s estimate drops from 266 to 247 tasks. Buy broader task coverage first.

Compare mean paired task differences. Bootstrap tasks and trials for uncertainty, flip signs for the paired test and apply Holm correction across planned comparisons. With fewer than ten eligible main tasks, report **No verdict**.

[Reproduce the sample-size calculation](../wiki/methods.md#choose-n) · [Verdict rules](../wiki/methods.md#read-a-verdict) · [When to withhold a conclusion](../known-limits.md)
