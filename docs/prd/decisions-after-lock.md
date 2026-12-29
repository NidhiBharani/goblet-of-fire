# Decisions made after the PRD was locked

The workbook is the source for everything else in this folder. These decisions were made by the owner during the build and override it where they differ. The workbook has not been updated for them yet.

| Date | Decision | Overrides |
|---|---|---|
| 2026-12-26 | The platform has its own model gateway in front of the proxy link (ADR-0006). | The stack page's per-trial LiteLLM keys. |
| 2026-12-26 | An Engineer sees the expected value of every check, to debug a failed trial. The reference solution (the Answer) and the rubric's examples stay hidden from an Engineer who is not also an Author. | Permissions: task.view "without the answers" as applied to checks. |
| 2026-12-26 | Milestone 1 has no way to add an Engineer. Only the first admin signs in until invitations arrive in milestone 6. The Engineer role and its refusals are still built and tested. | Nothing. |
| 2026-12-26 | No fake harness. Every harness is real, starting with Pi, which is a supported harness beside Hermes and OpenCode. Tests replace the model with a canned model, never the harness (ADR-0008). | Spec #1's fake harness. Adds a third harness to HAR-02. |
| 2026-12-26 | Each trial has its own network and one of three network policies: No internet (default), Limited (allowed domains) or Internet. Never container to container (ADR-0007). | The stack page's single sandbox network. Extends RUN-11. |
| 2026-12-26 | The first admin's one-time link lasts 24 hours, as a named setting. If it expires unused, a restart writes a new one to the setup log. | Nothing; the PRD gave no value. |
| 2026-12-26 | The platform never assigns a cause to a failure by itself (ADR-0011). A trial where a check could not run (a pattern that takes too long, the grading service failing) ends "Failed: awaiting diagnosis" with the grader's own error as the reason. It counts as a failure by default; every view that shows a pass rate or a verdict has a filter to leave such trials out. | rules.md: adds a trial result. The earlier reading that such a trial is "Failed: wrong result". |
| 2026-12-26 | A person can start a cross-check from any failed trial: the same task version on other configs, spend shown first, trials marked and never in a verdict, result as a grid. A person then assigns a diagnosis: model, harness, config, task or platform, with a note, recorded in the trail. Model, harness or config keeps the trial Failed with that cause; task or platform makes it Not scored, and a fixed task is regraded from stored output. Built in milestone 5. | features.md: adds to failure analysis (FAL). Needs new storyboard screens. |
| 2026-12-26 | A check pattern that does not compile is refused when the task is saved. | Nothing. |
| 2026-12-26 | Deferred, good to have: suggested causes and fixes drawn from past diagnoses, each accepted or rejected by a person. Milestone 7. | Adds a Should feature. |
| 2026-12-28 | Each task belongs to one task set, including its first draft. A copy in another set is independent. Each config version specifies a profile for its harness or **No profile**. Compatible builds of that harness can reuse a profile. Every chosen config runs the same selected tasks. | [Milestone 9](https://github.com/NidhiBharani/goblet-of-fire/issues/90) and [ADR-0015](../adr/0015-configs-and-deployments.md) replace standalone Agents, selection by agent and agent-specific verdicts in new experiments. Updates AGT-01, PRJ-02, TSK-01, RUN-17 and CMP-09. |
| 2026-12-28 | Playground lets people try configs privately. Chat and API deployments select their own config versions, limits and enabled states. API callers cannot override the version. Disabling a deployment blocks new messages immediately, lets accepted requests finish and preserves history. | [Milestone 9](https://github.com/NidhiBharani/goblet-of-fire/issues/90) updates CHT-01 and CHT-03 to CHT-05, including the simultaneous switch of Chat and the API. |
| 2026-12-29 | Build contains Model Configs, Harness Configs and Playground. Manage instructions, tools, skills, memory and execution budgets inside Harness Configs. Keep instructions inline and reuse skills and seed memory inside that editor. Evaluate groups Task Sets and Experiments. Deploy separates Chat Deployments and API Deployments. Remove the standalone Configs and Agent profiles pages. | [ADR-0016](../adr/0016-compose-configs.md) replaces the Milestone 9 profile and combined config workflow. Start with fresh data. |
| 2026-12-29 | The experiment matrix covers harness config × model config × variations of their settings. Choose any two dimensions as rows and columns and filter the rest. Select cells, rows, columns or all combinations. Show reasons for incompatible choices and preview cost. Support planned comparisons along a dimension as well as against the overall baseline. | Extends the experiment grid and baseline comparisons. |
| 2026-12-29 | Use the same matrix for a single task. Show pass rate, cost, latency and tokens for each combination, with its trials and traces one click away. | Extends per-task analysis to all selected dimensions. |
| 2026-12-29 | Playground supports private changes and replay. Either component can be saved independently as a new version. Deployments can switch either version and roll back the pair in one action, keeping the endpoint, keys and limits. Allow compatible pairs without an evaluation and show **Not evaluated**. Block new executions if a pinned dependency is unavailable and offer an explicit upgrade. | Extends the Playground and deployment decisions from Milestone 9. |
| 2026-12-29 | Experiment overrides leave saved versions untouched. Allow explicit skill combinations, including no skills. Lock the source versions and effective settings for every selection. Explain duplicates and share a run for equivalent combinations within the experiment, preserving all planned repetitions. | Extends the experiment grid to settings within each config. |
| 2026-12-29 | People with viewing and experiment-run permissions can compose experiments using existing resources. Editors can save either or both sides of a result with their evaluated settings. Reusable configs, skills and seed memory support creation, editing, versioning, duplication, project copy, archive, restore and usage history. | Separates experiment composition from editing shared resources. |

## Deployment permissions

Milestone 9 and [ADR-0015](../adr/0015-configs-and-deployments.md) retire `agent.edit` and replace `agent.view` with the grant below. Existing custom roles with `agent.view` retain that scope as `deployment.view`. Publishing and switching still require `config.live`. Keys and limits still require `api.manage`.

| Area | Permission | What it allows | Applies | Admin | Engineer | Author | Reviewer | Decision maker |
|---|---|---|---|---|---|---|---|---|
| Building | deployment.view | List deployments, including selected versions, status, limits and change history. List or read historical Agent names and IDs. | Their projects | Yes | Yes | Yes |  | Yes |

## Failure diagnosis

[ADR-0020](../adr/0020-one-oracle-for-review-and-grading.md) allows an Oracle acting for an authorized user to record a cause immediately. A human can override it. Reviewers can inspect the failed trial without general access to experiments.

| Area | Permission | What it allows | Applies | Admin | Engineer | Author | Reviewer | Decision maker |
|---|---|---|---|---|---|---|---|---|
| Running | trial.diagnose | Inspect failed trials and record or override their diagnosis | Their projects | Yes | Yes |  | Yes |  |
