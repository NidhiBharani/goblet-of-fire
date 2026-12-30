[Wiki](../README.md) / [Choosing tests](workflow.md#choosing-tests) / **Assertion map**

# Assertion map

Historical split by original test block. Each block includes helpers and loops. Unlisted tests stayed in place. The author, reviewer and decision-maker journeys added coverage.

Use [the test map](../../packages/testing/selection.ts) for current selection.

<details>
<summary>Browser · startup, cleanup, engineer and calibration</summary>

Network checks target the **Outside addresses** textbox. Proxy checks cover both **Not set** values and the **Action needed** reason.

| Original block | Destination and coverage |
| --- | --- |
| `e2e/tests/left-behind.spec.ts` · the trials of all the other tests left nothing behind | Same test and poll of containers, networks, gateway tokens and egress rules. When there are no attempts, `cleanup-probe.ts` starts Order total through the API and waits for a real result. A chat in `left-behind.spec.ts` must hold a gateway token during its reply and nothing after it. Fresh browser parts also check their own attempts and chats before removing the stack. |
| `e2e/clean-clone/first-start.spec.ts` · sign-in page and default account, tasks and canned model | Both tests unchanged, including the password form and refused Engineer sign-in. |
| Same file · default network policy, no proxy link, canned model switched on | Same three tests, with the password link and session prepared by API. The two trials still run through the browser. |
| Same file · the trials left nothing behind | Same poll with an API-authored arithmetic task and a real trial if run alone. |
| `engineer-journey.spec.ts` · an engineer reads the config and the task, runs and reads a trial, and is refused the status page | `house-config.spec.ts` checks the harness, settings, budgets and read-only controls. `order-total.spec.ts` checks the question, check and network policy. The original journey keeps the navigation and headings, queued and running states, trial links, terms, trace, grading, sharing and access refusal. |
| `engineer-journey.spec.ts` · an engineer runs a model comparison and follows a changed task to a failed trial and back | `recall-plan.spec.ts` checks the preset, size, draft, estimate, saving, lock and Started event. `recall-results.spec.ts` starts the same 12-task comparison via HTTP and checks completion, both screen checks, low-signal tasks, verdict, diagnosis filter, task change, trial, model call, return path, experiment list and tasks page. |
| `statistical-calibration.spec.ts` · an engineer follows the statistical calibration of a locked experiment on its Validity tab | `experiment-plan.spec.ts` checks the draft heading, unavailable Validity and save. `recall-plan.spec.ts` saves the 12 recall tasks for the same two models. In the original file the recovery case keeps lock, navigation, outage, live recovery, method, counts, labels and probability checks. The applied settings case keeps the 24 real scores, config choices, recorded settings and judge and review counts. The missing settings case keeps the supplied example, Run and Validity navigation, differing and missing evidence, trial link, agreement and calibration link. |

</details>

<details>
<summary>Browser · reviews, tasks, reports and experiments</summary>

| Original block | Destination and coverage |
| --- | --- |
| `reviews.spec.ts` · reviewer decides each item, carries earlier answers, declines and sees withdrawal | Three tests in the same file. The decision and decline case keeps the dashboard, queue, other assignments, approval, differences and decline. The two-change case keeps the human review, reply, draft persistence and version 2. The rubric case keeps flags, examples, links, history, sharing and withdrawal. |
| `reviews.spec.ts` · admin author selects policy, retries AI and either revises a draft or records a dismissal on results | Five tests in the same file cover policy persistence, retry, applying a suggestion, manual editing and dismissal through to the trial. Each creates its own task where needed. |
| `reviews.spec.ts` · two changes to the same words stay apart, and an engineer sees how each check ended | Unchanged. |
| `tasks.spec.ts` · the task list shows agents and tags and narrows to one agent, and a task shows its own | Unchanged. |
| `tasks.spec.ts` · an author writes, validates and publishes a task and starts a new version from its history | Four cases. The weighted task keeps form errors, validation, readiness and publishing. Changed check and question keeps the original experiment, versions, conflict, rescore request, review, withdrawal, private draft, and current and original run totals. It validates version 4 and marks it ready before reading current scoring. Memory keeps the estimate and three pilots. Import checks cover folder upload, invalid ZIPs, generated drafts and Excel round trips. Each case gets a separate project. |
| `tasks.spec.ts` · admin calibrates a canned judge, edits a rubric, tries a reply and opens the scored trial | `judge.spec.ts` keeps the thirty labels, final marks and agreement in calibration. Judge settings keeps the model overlap and saved pass mark. Rubric keeps editing, trial replies, upload, rubric tests, pilot, scored trial, changed model and extra marks. The latter cases can prepare eligibility over HTTP. |
| `experiment-run.spec.ts` · lock and count trials, event order, automatic proxy recovery, repeat | Four Plan tab tests exercise the four original forms, including disabled lock before saving and the saved status. The four original tests open matching API drafts and retain the lock action, queue, limits, budget, event order, fault, recovery and repeat assertions. |
| `experiment-results.spec.ts` · an engineer opens the verdict of a completed experiment, and leaves out the trials awaiting diagnosis | The running case checks unavailable sections and pending runs. Two read-only cases share a comparison, one checks the verdict, conditions and spend and the other checks the filter, task changes, trial links, navigation and list. Making a rescore official has its own run for both versions and their evidence. |
| Same file · No verdict names its rule and the fix · the plan locks a separate agent comparison · only planned pairs have verdicts | Unchanged in `experiment-results.spec.ts`. |
| Same file · from verdict to a failed trial · a suggestion remains separate · an engineer compares trials | Unchanged in `failure-analysis.spec.ts`, including cross-checks, correction, suggested causes, trial comparison and the permission checks. |
| Same file · an engineer compares runs, publishes evidence and shares that version with a decision maker | `run-history.spec.ts` checks the harness trail separately from the 30-trial comparison, original scoring, figures and blank report. `reports.spec.ts` checks publishing, email, two versions and downloads. The separate decision test prepares two publications via HTTP and checks the dashboard, decisions, print view and earlier evidence. |
| Same file · an engineer previews a grid and reuses its setup for the same ten tasks | Unchanged in `experiment-grid.spec.ts`. |

</details>

<details>
<summary>API and adapter kit · sample checks, chat, recovery and judging</summary>

| Original block | Destination and coverage |
| --- | --- |
| `apps/api/test/samples.test.ts` · every reference passes, untouched work fails and the canned judge separates the examples | A clean project starts empty. API-authored control, memory and rubric cases check references and negative controls. The default harness runs one- and two-session trials plus three memory pilots. |
| `apps/api/test/chat.test.ts` · a details key gets steps · the fifth concurrent chat · revoking a key during a reply | All assertions stay in their tests. Each now makes its own config live through HTTP before starting a chat or making a keyed request. |
| `apps/api/test/orchestrator.test.ts` · task validation and offline suites | All five cases, including both command failures and the README import and replacement, move intact to `task-validation.test.ts` in tasks. They start with their own default settings. |
| Same file · invalid arguments, early stopping and opposite checks · each installed harness · a container that cannot be made | Three cases keep the rule, missing tool trace and category checks. The complete harness loop and usage checks run with default limits. The missing image case restores the image tag itself. |
| Same file · queued terms, small limits, timeouts, restarts, grading outages and missing image | All cases move intact to `trial-recovery.test.ts` on a fresh platform. The default limits, isolation, failure categories and installed harnesses stay in `orchestrator.test.ts`. The judge fault and budget precedence check moves unchanged to `judge-fault.test.ts` in the API part. |
| `apps/api/test/judge.test.ts` · only people label the calibration set, and only an eligible real model scores trials | Five isolated cases in the same file. Uncalibrated rubric keeps validation, pilot and start refusals. Human labels keeps assignment, marks, estimate, calibration figures and locked labels. Scoring keeps costs, hidden evidence, warnings, fault attempts, budget and export privacy. Rescoring keeps publication, revisions, exclusions, interrupted scoring, official versions, coverage, history, pinned and changed judge and repeat refusal. New replies keeps blind marking, archive and deletion, and calibration of 31 replies. |
| `apps/api/test/building.test.ts` · admin makes and renames a project · archive hides a project | Both project lifecycle blocks move to Platform in `projects.test.ts`. Configs keeps all skill, memory, profile, agent, config, lock, capability and copy assertions. Each file starts its own API. |
| `apps/api/test/test-experiments.test.ts` · all three tests | Same assertions in `test-tasks.test.ts`, which needs the same platform set up twice. It runs in Tasks and Experiments. |
| `apps/api/test/record-demo.test.ts` · record a real comparison for first start | The full comparison, report publication, requests and recording validation now run in Platform. Only the explicit recording command writes the demo file. |
| `eval/adapter_kit/tests/test_adapters.py` · all parametrized checks | Each real release runs once in its harness part alongside that folder's tests. `harness-kit` retains the contract, structure, language split and real second-adapter installation checks. The `harness` command selects all four parts. |

</details>

<details>
<summary>API · results, reporting and diagnosis</summary>

| Original block | Destination and coverage |
| --- | --- |
| `apps/api/test/experiment-results.test.ts` · a completed experiment has a verdict for each planned comparison, with awaiting diagnosis counted and left out | The original file keeps the completed state, both lists, diagnosis counts and planned statistics. A second read-only case keeps all exploratory pair requests and the reread of both recorded forms. They share the 33 trials. |
| Same case · report, dashboard and history | `report-history.test.ts` keeps the running state, activity, refusals, replay of the 33-trial export, draft, permissions, publication, limitations, both versions, dashboard interval, history filters, comparisons and version links. `report-sharing.test.ts` creates two versions over HTTP and checks role scope, file access, emails and delivery. `report-decisions.test.ts` starts on an empty dashboard and checks budget, three runs, both roles, three decisions, deletion refusal, archive, restore and exports against its own two versions. |
| Same file · a config that passes less · follow-up looks for the gap | Same assertions. The former creates its own earlier model comparison for the report limitations. |
| Same file · twelve main tasks · grouping · cancellation · repeat | `result-grid.test.ts` keeps the agent grid and grouping assertions with separate measure, grader and off cases. The cancellation test runs unconditionally. The repeat still compares two completed runs. |
| Same file · without grading · last attempt · five figures · missing rates · delete an unpublished experiment · a price first recorded after saving | `result-figures.test.ts` keeps these blocks. Missing price runs independently of missing rates and cost per pass. |
| Same file · review counts saved replies · task correction | `result-corrections.test.ts` keeps both cases including task validation, export, rescoring and trial evidence. Task changes stay off the platform used for failure analysis. |
| Same file · drill-down · cross-check · default model · omitted tools and files · diagnosis while running · low-signal · accepting advice | `failure-diagnosis.test.ts` keeps all seven blocks. Default model suggestions on and off are separate cases. |

</details>

<details>
<summary>API · run controls, budgets and memory</summary>

| Original block | Destination and coverage |
| --- | --- |
| `apps/api/test/experiment-run.test.ts` · two configs · run settings · Not scored retries · copy · exact releases · container fault | Unchanged in the original file. |
| Same file · calibration of locked design · worked out once · without grading | `run-calibration.test.ts` keeps all calibration checks in Results. After comparing the locked design and grading response the first case can cancel unused trials. |
| Same file · changing concurrency · pause and resume · no starts after pause · cancel · cancelled while grading · take turns · total concurrency | `run-control.test.ts` keeps the seven blocks and their original counts and ordering checks. |
| Same file · both rate limits · proxy outage · intervening answer · owner recovery | `run-provider.test.ts` keeps the five cases with their service limits and provider settings. |
| Same file · estimate from earlier trials · plan prices and spending cap · token cap · budget stream | `run-budget.test.ts` keeps all four with default provider settings. |
| Same file · linked sessions and memory · step budget evidence | `run-memory.test.ts` checks sessions and budget, seeded and disabled profiles, ordered shared memory and failed retries separately. The retry case keeps its completion check. It has no proxy outage overrides to clear. The applied settings evidence case stays intact. |

</details>
