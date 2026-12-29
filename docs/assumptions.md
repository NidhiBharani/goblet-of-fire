# Assumptions and decisions

The numbers below count statements in [Assumptions](prd/assumptions.md) in order, starting at “Everyone signs in”. **Holds** means the implementation supports the statement. **Overridden** gives the narrower or replacement rule. **Untested** identifies an external or empirical claim that code cannot establish. This review used source and written tests. No real model was used.

## Workbook

| Row | Status | Reading in this build |
| --- | --- | --- |
| 1 | Holds | People use individual accounts, self-registration and permission-controlled email. |
| 2 | Holds | Setup creates the first admin and issues a one-time password link. |
| 3 | Holds | Roles grant permissions. Routes require declared permissions. |
| 4 | Overridden | A draft can override experiment settings inside admin limits. Global settings and permissions remain outside it. After lock only operational controls such as concurrency and spending cap can change. |
| 5 | Overridden | The judge uses the gateway and proxy link. The real model matters because eligibility checks its identity. |
| 6 | Holds | No minimum difference by default. A plan may set one before lock. |
| 7 | Holds | One proxy link supports discovery, sync and model management. Live discovery remains untested. |
| 8 | Holds | Registration supports templates and web drafts using the default model. A person approves. Web drafting quality is untested. |
| 9 | Holds | The editable capability map stores JSON entries for adapters, families and pair overrides. |
| 10 | Holds | Harness folders share an adapter interface and vocabulary of settings. Each declares support. |
| 11 | Overridden | House harness uses memory on. The [config schema](../apps/api/src/configs/config.schema.ts) defaults omitted memory mode to off. Comparisons use saved settings. Pi and OpenCode lack native memory. |
| 12 | Holds | One host, with a fresh Docker container per attempt and separate offline containers for hidden tests. |
| 13 | Overridden | Compare selected combinations on the same tasks. New plans can group results by measure or grader. |
| 14 | Holds | Off is a valid memory mode. It cannot itself cause a failure label. |
| 15 | Holds | The task chooses AI and human, AI only, human only or none. Readiness follows the selected mode. |
| 16 | Holds | Task review examines prompt, scoring and alignment. Judge calibration and reply labels are separate activities. |
| 17 | Holds | In AI-only review an author can dismiss a finding with a reason. |
| 18 | Holds | Judge eligibility uses separate human-labelled replies. Real agreement is untested. |
| 19 | Overridden | Playground is private. Each Chat or API deployment selects its own pair of saved versions. |
| 20 | Holds | Chat exposes harness, model and settings. Inspecting inner steps requires permission. |
| 21 | Holds | Model configs, harness configs, model entries, harness releases and task content have versions. Question, reasoning, answer, criteria and checks travel together in a task version with part history. |
| 22 | Holds | Run history provides a shared view of stored runs. It is not a backup of the database. |
| 23 | Holds | People edit drafts, restore versions and rescore or compare within their permissions. |
| 24 | Holds | Self-registration alone grants no project access. An invitation can confer a role after confirmation. |
| 25 | Holds | Project roles are scoped. Admin is platform-wide. |
| 26 | Holds | Mailpit receives local mail until a mail server is configured. |
| 27 | Holds | Looser analysis settings appear among report limitations. |
| 28 | Overridden | A harness config pins a build, inline instructions, tools, skills, memory and trial budgets. |
| 29 | Holds | Four skill tasks fall below ten for a verdict. |
| 30 | Overridden | The Focused business harness config covers online orders, returns and complaints. Select this harness version explicitly. |
| 31 | Holds | Criteria belong to a task's rubric and receive binary marks with weights. |
| 32 | Holds | A harness crash fails the trial. A container fault is distinct. |
| 33 | Holds | Engineers alone cannot read the reference solution. Expected check values are visible. |
| 34 | Holds | No internet is the default. Task requests are bounded by platform and experiment policy. |
| 35 | Overridden | Manual comparisons cover model, harness and settings. Memory and skill presets look for pairs that hold other settings fixed. The requested two-config memory experiment remains unrun. |
| 36 | Holds | [House model and House harness](../apps/api/src/setup/sample-project.ts) select the default harness (Hermes), gpt-6-luna and memory on. The plan chooses its own baseline. |
| 37 | Holds | Settings are defaults and assumptions. They supply no measured evidence. |
| 38 | Overridden | Compose starts no LiteLLM service. Bring a proxy link or enable the canned model. |
| 39 | Overridden | A person must label the initial 30 for judge calibration. A checks-only experiment without a judge can run before this. |
| 40 | Holds | Kappa is descriptive. Agreement and failure of known bad replies determine eligibility. |
| 41 | Holds | Edits produce a new task version with changed parts subject to its review mode. |
| 42 | Overridden | Each planned comparison uses all selected tasks. Extra comparison pairs share the runs and the correction. |
| 43 | Overridden | Playground, Chat and API calls count toward the project budget and stay out of verdicts. Each deployment also has its own limits. |
| 44 | Holds | Chat needs sign-in and apps use API keys. |
| 45 | Holds | The [catalogue](../tasks) has 32 tasks including 12 memory tasks. The six-task simulation conflicts with today's verdict floor. |
| 46 | Holds | Reasoning explains correctness to the judge. Answer holds a reference solution or passing example. |
| 47 | Holds | Version saves carry a reason. Setup and automatic changes can supply it. |
| 48 | Holds | Changed questions cease to be shared tasks. Scoring changes can be applied to stored replies, subject to available evidence and judge marks. |
| 49 | Holds | Review can retain answers for unchanged parts. |
| 50 | Holds | [Report limitations](../apps/api/src/reports/limitations.ts) count prior experiments using the tasks. |
| 51 | Overridden | NestJS and Vue use TypeScript, harness workers use Python. ADR-0001 keeps the queue entirely in TypeScript. |
| 52 | Overridden | Rescoring and a shared baseline save calls. Prompt caching depends on the provider. No cache discount or statistical early stopping is built into the estimate. |
| 53 | Untested | The tasks ship in the repository. Their provenance cannot prove exclusion from training data. |
| 54 | Overridden | A separate judge family is preferred. Overlap is reported as a limitation and no particular trio of models is mandatory. |
| 55 | Holds | The Hermes adapter treats memory at session start as a load. Native behaviour with real replies is untested. |
| 56 | Holds | OpenCode uses instructions and skills and declares no built-in cross-session memory. |
| 57 | Overridden | The gateway applies temperature when supported. The implementation avoids relying on the OpenCode agent setting. Upstream behaviour is untested. |
| 58 | Untested | The canned catalogue exercises model lists, limits and optional prices. Real LiteLLM access to Mistral 5 Nano depends on the proxy key. OpenAI Luna uses a separate environment key. |
| 59 | Untested | Temperature restrictions are encoded in the capability map. House model leaves it unset. No live provider behaviour was checked. |

## Decisions after lock

In [the owner's order](prd/decisions-after-lock.md), all dated 26 December 2026.

| Row | Status | Effect |
| --- | --- | --- |
| 1 | Holds | Own gateway and scoped tokens replace virtual keys. |
| 2 | Holds | An Engineer can inspect expected check values. Author access protects the Answer and rubric examples. |
| 3 | Overridden | The first-admin-only milestone ended. Invitations and project roles now admit Engineers. |
| 4 | Holds | Pi, Hermes and OpenCode are real harnesses. Tests script the model only. |
| 5 | Holds | Isolated networks support No internet, Limited and Internet. Experiments restrict the last option as described below. |
| 6 | Holds | FIRST_ADMIN_LINK_HOURS defaults to 24. Setup renews an expired unused link on restart. |
| 7 | Holds | A check that cannot run gives Failed: awaiting diagnosis. Default analysis counts the failure. Exclusion counts it as missing. The [Oracle or a person](adr/0020-one-oracle-for-review-and-grading.md) can assign the cause. A person can override it. |
| 8 | Holds | A cross-check previews spend and stays outside the verdict. Model, harness or config diagnoses preserve failure. Task or platform diagnoses exclude the result. Rescoring uses stored output. |
| 9 | Holds | A pattern that cannot compile is refused on save. |
| 10 | Holds | [Suggestions](../apps/web/src/trials/TrialSuggestions.vue) draw on past diagnoses. A person accepts or rejects them. |

## Build decisions beyond the workbook

The [ADRs](adr) and [issue discussions](https://github.com/NidhiBharani/goblet-of-fire/issues) narrow several requirements. Issue numbers below refer to that tracker.

- **Boundaries (#1, #3, #8, #14, #17).** ADRs 0001–0004 and 0006–0008 choose generated contracts, one orchestrator with Docker access through a proxy, PostgreSQL for evidence, stdout events, gateway tokens, isolated egress and real harnesses. Folder discovery replaces a central image list. Signal exit 143 is interpreted in context. Contract fixtures, kit and canned model checks supplement the four behaviour seams in the [workflow](agents/workflow.md).
- **Evidence (#20, #21, #27, #34).** ADRs 0009–0012 preserve NUL-containing evidence as JSON, require a person for diagnosis and pair call rows with trace events. “Cost per passed task” divides by passed trials, including repeats. Unknown usage stays unknown. The [cost estimate](cost-estimate.md) records the assumed token split and duration.
- **Plans (#20, #23, #39, #46, #53).** ADRs 0013–0014 use one validated plan document and database-backed run order. The owner or admin edits and starts a draft. ADR-0015 assigns tasks to a task set. ADR-0016 defines a config as a model version paired with a harness version. Thirty steps is a default. Admin token ceilings apply to every config. Compatible presets share main tasks and baseline. All-task figures use tasks with a majority scored per config.
- **Inference (#20, #28, #29).** ADR-0005 takes tasks as the unit. Two-sided sign flips, Holm interval levels, the six-task discrepancy and different variation assumptions for planning and statistical calibration are detailed in the [design](design/design-document.md#statistical-method-and-choice-of-n).
- **Operations (#32, #35, #36, #39, #51).** Hold new work on a rate-limited model. Pause on repeated provider faults and resume after recovery. Recover a surviving attempt where possible, otherwise apply retry terms. Cancellation leaves unfinished trials without a result. Repeating preserves pinned versions with a new seed and requires accepting tighter limits. The build question about unrestricted Internet remains resolved provisionally as standalone trials only. An experiment permits a finite list or none.
- **Versions and tasks (#69, #74, #78, #79, #83).** Reinstallation changes build availability. New releases ship in folders. Draft task editing uses the task screen. Imports allow 1,024 UTF-8 files and 10 MiB expanded. Published membership must cover copied task choices. Shipped tasks carry their source and mode without fabricated reviewers. Earlier installations retain their existing tasks.
- **Review and judging (#68, #76, #77).** Report review labels refer to the exact task version. Human-only alignment checks quoted text. Authors classify examples for repeated rubric tests. Current contributors cannot review their own parts, including after restoration. Initial labels must come from people. The kappa interval resamples whole replies. A completed rescore stays separate until selected as official.
- **Access and optional features (#57–#61).** Sharing requires email and resource permissions. Unconfirmed addresses receive invitations. The project budget follows UTC calendar months. Additional calibration labels stay private until finished. Diagnosis suggestions use project history, distinct from model-generated failure labels. The [demo](../apps/api/src/platform/demo.ts) replays a read-only recording under ordinary viewing permissions. The [demo test](../apps/api/test/demo.test.ts) checks the recorded verdict, trial evidence and behaviour after restart.
