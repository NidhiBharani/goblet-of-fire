# How a comparison earns a verdict

A frozen pair and its effective settings answer “what ran?”, a task version answers “what was asked?” and an attempt holds the evidence. A trial contributes at most one result, even if the platform had to try again. This is a description of the implementation and its test cases. No real model experiment or judge calibration was performed for this document.

## Architecture

[Compose](../../compose.yaml) runs on one Docker host. The fixed control network connects the following services unless indicated otherwise.

| Service | Responsibility and connections |
| --- | --- |
| web | Caddy serves the Vue UI and proxies browser requests under `/api` to api. |
| api | NestJS checks sessions and permissions, validates project data, saves versions and plans, queues work and serves progress and evidence. |
| migrate | Applies Prisma migrations and runs setup, including first admin, harness registration, capability map and sample data. |
| postgres | Durable state, versions, plans, evidence and reports. |
| redis | BullMQ hand-off and live change notifications. The database holds the run order. |
| orchestrator | Second API entry point. Dispatches trials, controls containers, persists evidence, requests grades and comparisons and recovers interrupted work. Also joins egress-control. |
| docker-proxy | Forwards allowed Docker operations to the host socket. Only the orchestrator manages trial containers. |
| runner-images | Compose provider on the host, outside the networks. Discovers manifests and builds versioned runners and the test runner. |
| gateway | Controls model calls and talks to the proxy link. Joins individual trial networks in addition to control. |
| canned-model | Optional scripted upstream on control for tests with real harnesses. |
| grading | FastAPI service computes checks, rubric marks, agreement, comparisons, sample size and statistical calibration over internal HTTP. |
| egress-proxy | Outside control. Receives policy and returns request records on internal egress-control, joins trial networks for outbound access and uses egress for public destinations. |
| mailpit | Local SMTP sink with a host-loopback inbox until an external mail server is configured. |

### From queue to result

1. Locking a plan creates runs and planned trials in PostgreSQL. The [dispatcher](../../apps/api/src/orchestrator/dispatcher.ts) gives free places to running experiments in turns, subject to concurrency, spend and rate limits. It queues the trial ID with BullMQ before marking the trial queued. A standalone trial goes straight to the queue.
2. The [trial runner](../../apps/api/src/orchestrator/trial-runner.ts) checks state and versions, resumes existing work when possible or creates a numbered attempt. It prepares a private network, gateway token, container and trial spec. The orchestrator consumes events as the harness runs and reconciles them with the gateway record.
3. The [ending rules](../../apps/api/src/orchestrator/ending.ts) check settings sent, provider faults, resource and time limits, budgets, refusals, exit and output. A harness crash counts as failure. A provider or container fault can trigger another attempt within the trial terms. A grading retry uses the saved output.
4. The orchestrator stores the result, releases resources and signals changes through Redis. The API reads durable state for the trial page. Completed experiments send the scored and missing observations to grading and save the comparison. A cancelled unfinished trial has no result.

## Adapter interfaces

[One JSON Schema](../../packages/contracts/schema/contracts.schema.json) generates TypeScript and Pydantic contracts. Python runs harnesses and computes scores. TypeScript owns the queue and writes state. The boundaries are the trial spec and output, event stream and internal grading requests and responses ([ADR-0001](../adr/0001-typescript-coordinates-python-touches-agents.md)).

**Harness.** A folder's manifest names the harness, current release, optional older releases, image base and optional default. Setup records availability and kit results separately for each build. The [runner](../../python/runner/src/runner) reads `/home/agent/trial-spec.json`. It receives prompts, starting files, instructions, skills, memory, tools, model settings, budgets and gateway access. Checks, reference solution and config identity stay outside.

The [adapter protocol](../../python/runner/src/runner/adapter.py) declares support with `capabilities()`. `prepare` configures the home and workspace and reports the installed version. For each prompt, `run_session` yields messages, tool calls and results, memory loads and writes, and skill events. `cancel` must tolerate repeated calls from another thread, even before a session starts. `report` returns usage and either completion, a step/token limit or a fault with source and detail. `collect` returns the final answer. `clean_up` removes sensitive state on every ending.

The runner adds session boundaries, limits and errors, streams JSON lines on stdout and writes the answer and file changes to `/home/agent/trial-output.json`. Exit 0 means finished, 10 budget reached, 20 error (consult the event and gateway record), 143 stopped by signal. The orchestrator interprets a stop with the time limit and cancellation state. An unexpected exit can indicate a container fault.

**Model.** A model entry names a model on the single proxy link. Sync records reported limits, prices and real model identity. Family matching starts from the capability map, with per-model and harness/model pair overrides. Without a match an admin reviews a template and approves a version. [Config validation](../../apps/api/src/capabilities/check-config.ts) checks the combination before use. Unknown settings cannot be selected for a run.

The model gateway accepts a scoped token, applies call settings, counts steps and tokens, handles provider retries and rate-limit waits, and supplies model call evidence. The upstream credential stays outside the runner. Compose also supplies proxy configuration to the API services. This replaces the stack drawing's LiteLLM virtual keys.

## What persists

The [Prisma schema](../../apps/api/prisma/schema.prisma) separates editable identities and working state from insert-only versions.

- A project groups model configs, harness configs and task sets. TaskDraft is editable. TaskVersion snapshots the question including sessions and files, reasoning, answer, criteria and checks. TaskVersionState and TaskValidation can change separately. TaskSetVersion lists task version IDs.
- ModelConfigVersion pins a ModelEntryVersion and per-call settings. HarnessConfigVersion pins an installed build and owns instructions, tools, memory, budgets and reusable skill and seed memory versions. HarnessBuildStatus tracks installation and kit results independently. The [project API](../reference/configs.md) exposes the two libraries.
- [Resolution](../../apps/api/src/configs/resolve-config.ts) checks eligibility and compatibility, applies overrides and records exactly which settings take effect. ConfigVersion is an internal snapshot of the pair. Disabled skills and unused seed memory are omitted from its effective settings. The original selections stay in the matrix.
- Experiment holds the validated plan as JSONB, owner, lifecycle, lock and seed. Run links one distinct effective config to the experiment. Equivalent cells share a run within that experiment. Trial pins task version, snapshot, terms, model entry and capability references. Its run and place can be absent outside experiments.
- Each Chat or API deployment has its own release history. A version switch or restore selects a saved pair and leaves keys and limits with the deployment. Evaluation status follows scored trials for matching effective settings in the same project.
- Attempt belongs to a trial and keeps its own timing, ending and output. TraceEvent is ordered by attempt ID and position. A ModelCall row at that position makes spend searchable. Trace, output and check evidence use PostgreSQL JSON where escaped NUL must survive. The last attempt determines the original result.
- TrialScore and ScoreVersion preserve scoring history. A rescore uses stored outputs and can become official. Diagnosis can change the effective result. RevisedResults remains distinguishable from the recorded comparison. ReportDraft is editable and ReportVersion freezes a publication.

### Database enforcement of insert-only records

The [PostgreSQL baseline](../../apps/api/prisma/migrations/20261230000000_baseline/migration.sql) defines the guards. A version number, hash or foreign key alone does not prevent edits.

| Tables | What PostgreSQL refuses |
| --- | --- |
| `HarnessBuild`, `TaskSetVersion`, `ModelEntryVersion`, `CapabilityEntry`, `ModelAssignment`, `ExperimentLimitsVersion`, `LiveConfig` | The `insert_only` row trigger rejects updates to any column and deletes. |
| `ProjectBudget`, `BudgetAlert`, `CapabilityTest`, `CalibrationLabel`, `SuggestionResponse`, `ReportVersion`, `ReportDecision`, `DemoPage` | The same unconditional row guard rejects updates and deletes. |
| `ModelConfigVersion`, `HarnessConfigVersion`, `SkillVersion`, `SeedMemoryVersion`, `DeploymentChange`, `ConfigVersion`, `TaskVersion`, `BehaviourProfileVersion`, `Diagnosis`, `RevisedResults`, `FailureLabel`, `PlatformModelCall` | Updates always fail. Deletes fail unless the transaction sets `goblet.delete_item` to `on`. The baseline permits this exception for [permanent deletion](../../apps/api/src/platform/delete.ts). |
| `AddedReply` | Updates and deletes fail only when the old state is `labelled`. The transition into that state is allowed. |
| `ActivityEntry` | The statement trigger rejects UPDATE, DELETE and TRUNCATE, even when no row matches. The row guards above do not cover TRUNCATE. |

No insert-only guard applies just to deletes or just to particular columns. The `slug` triggers on `Agent` and `Config` generate a slug on insert or an update targeting that column. They do not refuse changes. The `index_steps` trigger projects each saved task into ordered `TaskStep` rows. A separate trigger refuses direct changes to those rows.

The following records have **no insert-only trigger**. Application rules and relational constraints still apply.

- Identities, drafts and status include `Project`, `ModelConfig`, `HarnessConfig`, `Agent`, `Config`, `Task`, `TaskSet`, `ModelEntry`, `BehaviourProfile`, `Skill`, `SeedMemory`, `HarnessBuildStatus`, `VersionDraft`, `TaskDraft`, `TaskVersionState`, `TaskValidation` and `ReportDraft`.
- Execution and evidence include `Experiment` (including the locked plan), `Run`, `RunEvent`, `Trial`, `Attempt`, `TraceEvent`, `ModelCall` and `CrossCheck`. In particular, the guard on `PlatformModelCall` does not extend to an attempt's `ModelCall` rows.
- Scoring and analysis include `TrialScore`, `ScoreVersion`, `ExperimentResults`, `StatisticalCalibration` and `JudgeCalibration`. The official score selection can change while the application retains earlier scores.

## Isolation and reproduction

[Trial containers](../../apps/api/src/orchestrator/trial-containers.ts) get a fresh container and isolated internal network per attempt. A read-only root, dropped capabilities, bounded processors, memory, processes, workspace and time limit the attempt. Disk usage is monitored, so a burst can exceed the limit before detection. Cleanup removes the container and network. The gateway is reachable under every policy. No internet is the default. Limited permits listed domains through the egress proxy. Internet allows public destinations through it. Private, link-local, host and other trial destinations are excluded by design. Configure the host's own public addresses in `EGRESS_REFUSED_ADDRESSES`. Experiment settings allow only no outside access or an allowed list, so unrestricted Internet tasks are for standalone use.

Sessions share the trial's home. Off disables memory, On starts fresh and On from seed supplies the harness config’s selected seed. Shared mode serializes work in a run and carries forward memory files from an earlier completed or graded attempt, falling back to the seed. Those trials are dependent and cannot yield a verdict.

[Run order](../../apps/api/src/experiments/run-order.ts) shuffles rounds and the config order within each round using the lock seed. A round fixes task and trial number. Stored positions permit recovery. Seeded analysis can be repeated on saved observations. To run again, preview a repeat, resolve missing builds, versions, model or judge availability and accept the exact changes required by today's limits. A repeat links to the original, keeps task versions and effective settings and deliberately draws a different seed. A duplicate is an editable draft. Neither freezes remote model weights, alias routing, tool responses, network content, rate limits or concurrent timing.

## Graders and validation

[Oracle review and rubric grading](oracle-and-rubrics.md) covers different valid replies and the separate review, grading and diagnosis steps. [MCP](../reference/mcp.md) supports an explicit external Judge for experiments and rescoring. The following calibration details describe the built-in model route.

[Checks](../../python/grading/src/grading/checks.py) compare answer text, patterns, file presence, content, JSON values and allowed changes. Invalid patterns are rejected on save. Matching has a one-second timeout. After the agent finishes, the orchestrator reconstructs the workspace and supplies hidden tests to a fresh offline test container. Exit zero passes, nonzero fails and a missing exit means the check could not run. A grader unable to run a check leaves Failed: awaiting diagnosis. It counts as failure by default. The exclusion view treats it as missing. A person can cross-check on other configs outside the verdict and diagnose a task or platform fault as Not scored.

The [judge](../../python/grading/src/grading/judge.py) sees task material and output without config identity. It must return one binary mark per criterion, a reason and a quote found in the normalized evidence. Empty output earns no marks. Four unsuccessful attempts to obtain valid marks leave a judge fault, Not scored. The rubric uses the percentage of weight met, its pass mark and required criteria. All-must-pass requires every check and the rubric to pass. Weighted scoring combines check weights and the rubric's fractional score at its weight, enforces required items and the combined pass mark, and blocks a check that could not run.

Calibration starts with 30 replies to ten questions, five marks each, including ten deliberately bad replies. People supply the labels. Eligibility requires at least 80% agreement and rejection of every known bad reply. Cohen's kappa and a 95% percentile interval from 2,000 bootstrap draws of whole replies describe agreement without deciding eligibility. No real judge agreement is claimed.

The written tests exercise these boundaries. [Grade HTTP cases](../../python/grading/tests/test_grade.py) compare literal answers, missing files, patterns and timeouts. [Orchestrator cases](../../apps/api/test/orchestrator.test.ts) exercise unit tests through trials. [Judge HTTP cases](../../python/grading/tests/test_judge.py) cover combined marks, judge failure and the eligibility boundary. [API cases](../../apps/api/test/judge.test.ts) exercise human labels, eligibility and rescoring with canned replies. Task validation checks a passing solution and failing untouched workspace, with labelled good and bad examples for rubrics.

## Statistical method and choice of N

[ADR-0005](../adr/0005-tasks-are-the-unit-of-analysis.md) makes tasks the unit because repeats of one task are correlated. The [comparison](../../python/grading/src/grading/comparison.py) implements the [verdict rules](../prd/rules.md).

1. Divide passes by scored trials for each task and config. Keep a pair only when more than half the trials on **each** side were scored. Average compared minus reference across retained main tasks with equal weight. Other tasks, cost, time and tokens cannot change the direction.
2. For the interval, draw 10,000 bootstrap samples of paired tasks with replacement. Within each sampled task resample scored trials separately on each side. Take equal-tail percentiles of the mean differences. If every task difference is zero use ±min(1, 3 / tasks).
3. The two-sided [paired permutation test](../../python/grading/src/grading/permutation.py) flips the signs of task differences and counts absolute sums at least as large as observed. Enumerate all signs through 20 tasks. Above that use 10,000 random arrangements and add one to numerator and denominator.
4. Sort the p-values of all planned comparisons together, including pairs added along a matrix dimension. Each distinct pair counts once even when requested twice. At each step with m comparisons remaining, multiply p by m, cap at one and take the running maximum (Holm). Use interval confidence 1 − α/m. Default α is 0.05.
5. **No verdict** takes precedence for cancellation, shared memory, unplanned comparisons, fewer than ten retained main tasks, more than the allowed share unscored on either side (default 5%), or a verdict change when missing trials count as failures and the correction is recomputed. **Same** requires a preselected minimum and an interval strictly inside its positive and negative bounds. Otherwise a corrected p below α gives **Better** for a positive change or **Worse** for a negative one. **Inconclusive** shows the largest absolute interval endpoint.

Each non-baseline run is compared with the baseline. Additional reference pairs share the same trials. The correction counts comparisons while trial estimates count distinct runs.

The [sample size planner](../../python/grading/src/grading/planner.py) searches 10 to 2,000 main tasks for at least 80% correct-direction detection in 1,500 simulated runs at the strictest correction step. It draws task probabilities and trial counts, using variation 0.2, confidence 95% and seed 2208 from the API. It also shows the workbook approximation. For rates p and q, variance is (p(1−p) + q(1−q))/N plus squared variation. Divide by tasks and take the square root for the standard error. Multiply by the strictest two-sided normal critical value for the half-width.

The [Run size sheet](../prd/run-size.md) illustrates why N defaults to five. With 32 tasks, four configs and three comparisons, 640 trials give an approximate half-width of 9.60 points for 95% versus 99%. The approximation requires 337 tasks for that gap, still 299 at ten trials each. More distinct tasks usually help more.

For memory, use all 12 memory tasks as main tasks. Six cannot clear the ten-task minimum and their smallest exact two-sided p is 2/64, above 0.05/3. The sheet's simulated 18% detection at six therefore cannot be reproduced by this method. Its 12-task simulations report 100%, 91% and 45% detection for 20→80%, 40→80% and 50→75%, and 1% for no change. These are workbook simulations, not observations of any config.

[Statistical calibration](../../apps/api/src/experiments/statistical-calibration.ts) uses the locked design and seed, 1,500 simulations per scenario, zero between-task variation and 50→50% for the null alongside those three changes. Only the first comparison gets the change. The [grading service](../../python/grading/src/grading/statistical_calibration.py) applies the verdict rules including stops and reports verdict frequencies, false differences among unchanged comparisons and interval coverage. These conditional simulations cannot establish how representative the tasks are.
