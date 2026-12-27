# Goblet of Fire

An agent evals platform. It compares agent configs (harness x model x settings) over a task set and reports whether one is better, worse or inconclusive, with evidence.

Under construction. `docs/agents/workflow.md` has the milestones and `docs/prd/` what it will do. For a complete comparison with scripted replies, see [Plan and run an experiment](#plan-and-run-an-experiment).

## What it does today

- The first admin sets a password from a one-time link and signs in.
- A fresh sample project holds one config and four agents with eight tasks each, published together in one task set version.
- A trial of a config on a task runs in a container of its own, calls its model through the model gateway, and is graded by the task's checks, rubric or both. It ends with one trial result.
- The trial's page follows it as it runs. It shows the result, what each check looked at, expected and found, and the whole trace as a timeline.
- A trial runs under one of three [network policies](#network-policies): No internet, Limited or Internet.
- An admin sets the experiment limits under Project settings: the most time, tokens, concurrent trials, container size and outside addresses any experiment may use.
- An experiment is planned as a draft: a baseline, the configs to compare with it, the hypothesis, the agents and tasks, the main tasks and the trials per task. A preset fills in the baseline, the compared configs and the main tasks for a common change, or says what to set up first. Memory impact and skill impact cannot be filled in yet, as no config holds memory or a skill. The Plan tab shows the total of trials, what each config changes from the baseline and what is still missing. Its Sample size card says how many main tasks it takes to tell two pass rates apart, and keeps the chosen trials per task with the reason. The Settings tab changes the harness build, the model or a setting of a config in the plan; saving the draft makes that the config's next version, with a reason. It also sets the tasks used, the trials per task, how the trials run (concurrent trials, retries after platform faults, time limit, container size and outside addresses) and how the results will be analysed, for that experiment only: each value says where it comes from and can be reset, a value over an experiment limit is refused with the limit and who set it, and what is looser than the default is listed as a limitation.
- Any experiment can be duplicated from the list into a new draft of whoever does it. The copy has the plan without the hypothesis and names the experiment it came from. Before it is made, a dialog lists what it will hold, offers the newest version of each task that has one, and marks what the experiment limits no longer allow.
- Its owner or an admin locks a ready plan and runs it. Every config then runs every task the same number of times, several trials at once, in a shuffled order that mixes the configs. The Run tab shows when the plan was locked and how many trials are finished, running, waiting and not scored, and lists the run events: rate limits, retries and trials that are not scored, with the reason. Experiments that run at once take turns. The experiment is Completed when every trial has a result.
- While it runs, its owner or an admin can pause it, resume it, cancel it for good and change how many of its trials run at once. The Run tab lists each as a run event.
- A completed experiment has a verdict for each planned comparison, worked out by the grading service: Better, Worse, Inconclusive, Same or No verdict. The Results tab shows it with the change in points, the interval, the p-values, the failed trials and both pass rates, names the rule that stopped a verdict and what would fix it, and lists what was changed from the defaults. Trials that are Failed: awaiting diagnosis count as failures there, or can be left out.
- The Setup page says which services are reachable and whether there is a proxy link.

## Start

You need Docker Engine 28 or later with Compose 2.36 or later.

1. Copy `.env.example` to `.env`: `cp .env.example .env`. It works as it is, and describes every setting. For a platform you mean to keep, first change `POSTGRES_PASSWORD` and `ADMIN_EMAIL` in it.
2. **With no model key**, set `CANNED_MODEL=1` in `.env`. The example trial below then uses a scripted reply on the default harness.
3. Run `docker compose up` in this folder. The sign-in page is at http://localhost:8080. The first start builds the images, which takes some minutes.
4. Open the link that setup wrote for the admin, and set a password. `docker compose logs migrate`, in another terminal, shows it. It works once and for 24 hours. If it expires, start the platform again for a new one.
5. Open Tasks, choose **Total a messy sales file** and start a trial. On a fresh test installation with `TEST_TASKS=1`, choose **Order total**.

If the admin loses the link or the password, `docker compose run --rm migrate node dist/setup.js --new-link` writes a new link; setting a password with it ends every session of that account.

The canned model is test equipment: its results say nothing about a real model. `apps/canned-model/README.md` describes it. To switch it on or off later, change `.env` and run `docker compose up` again.

To call real models, set `PROXY_LINK_URL` and `PROXY_LINK_KEY` in `.env` to your LiteLLM proxy and an ordinary key for it. Only the model gateway holds the key. With neither these nor the canned model the platform starts, the Setup page says that no proxy link is set, and a trial ends as Not scored: provider fault for that reason. `apps/gateway/README.md` describes the gateway.

The first start makes a sample project with one config, on the harness marked `default` in `python/harnesses`, and 32 tasks from `tasks/`. Upgrades keep existing tasks, including Order total. An agent is a named group of tasks. Each task has one, and tags for its focus and what it measures. A task version states its network policy: No internet, Limited to a list of domains, or Internet. `WIDEST_NETWORK_POLICY` in `.env` sets the widest a trial may have, No internet when left out, and a trial of a task that asks for more is refused. Before you set it to `internet` on a machine that has a public address, name that address in `EGRESS_REFUSED_ADDRESSES` ([Network policies](#network-policies)).

A missing setting stops the start with a message that names it.

## Develop

You need Docker, Node.js 26, pnpm 11 and uv.

```sh
pnpm install
pnpm --filter @goblet/e2e exec playwright install chromium
pnpm check
```

`pnpm check` is the gate: generated contracts up to date, format, lint, types and every test, for TypeScript and Python. It stops at the first failure. `pnpm test` runs only the tests. Neither needs a `.env` or a model key: the tests run Pi itself, and replace only the model, with the canned model (ADR-0008). GitHub Actions runs the gate on every push. `pnpm format` fixes formatting.

| Folder               | What it holds                                                          |
| -------------------- | ---------------------------------------------------------------------- |
| `apps/api`           | The API, and the orchestrator as its second entry point (NestJS)       |
| `apps/gateway`       | The model gateway (NestJS)                                             |
| `apps/egress-proxy`  | The egress proxy: the only way out of a trial's network (NestJS)        |
| `apps/canned-model`  | The canned model: scripted replies in place of the proxy link, in tests |
| `apps/web`           | The web UI (Vue), served by Caddy, which also passes `/api` to the API |
| `packages/contracts` | The JSON Schema contracts between TypeScript and Python, and the TypeScript generated from them |
| `python/contracts`   | The Pydantic models generated from the same contracts                  |
| `python/grading`     | The grading service (FastAPI)                                          |
| `python/runner`      | The runner: runs one harness for one trial, inside its container       |
| `python/harnesses`   | One folder for each harness: its adapter, manifest, scripts and image  |
| `python/adapter_kit` | The adapter test kit, which every harness must pass                    |
| `e2e`                | Browser flows against the whole platform (Playwright)                  |

TypeScript and Python meet only at the contracts generated from one JSON Schema source: the trial spec, the trace event stream and the grading service's HTTP calls (ADR-0001).

`python/` holds only Python and every other source folder only TypeScript. The queue and every database write stay on the TypeScript side. `python/adapter_kit/tests/test_language_split.py` fails when a file is on the wrong side, when code of one side imports or starts code of the other, or when Python reaches the queue or the database.

Every API route names a permission from `docs/prd/permissions.md` with `@Needs`; without one it refuses everyone. It can name several, which a route then needs all of. A new route also needs its row in `apps/api/test/access.test.ts`, which calls every route as each role.

Two settings are for tests only and off by default. `TEST_ACCOUNTS_PASSWORD` makes accounts for two Engineers of the sample project and for someone with no role. On a fresh installation, `TEST_TASKS=1` starts with Order total in place of the 32 sample tasks. It adds tasks, under an agent of their own, that make a trial end in each way it can, each through the canned-model script its question names, and a config that differs from the seeded one in one setting. It also adds what tests of experiments run: two agents with 12 tasks each, whose results differ between two model entries in a known pattern, and a config for each pair of those models and two builds of the same harness. `apps/api/src/setup/test-experiments.ts` has the pattern. `.env.example` describes both settings.

Starting a trial puts a job, `{ trialId }`, on the BullMQ queue `trials`. A job can name a trial that no longer exists, when Redis was away as it was started; the orchestrator passes over it. The trials of an experiment get there one by one, as described [below](#experiments). Every change of a trial's state is published on the Redis channel `trial-changes` as `{ trialId, state }`, and each time its trace grows, `{ trialId }` on `trace-changes`.

`GET /api/projects/:projectId/trials/:trialId/progress` is a stream of server-sent events for a screen that shows the trial. The first message says where the trial is, and each later one that this has changed: its state, its result, its last attempt and how many trace events that has. The screen then reads the trial itself again. Redis only says when to look; what is sent comes from PostgreSQL, which is also looked at every 5 seconds. When nothing has changed an event of the type `unchanged` is sent, so a silent stream is a broken one. The stream ends with the trial's result, or when the trial is cancelled. `apps/web/src/api/use-changes.ts` follows it and connects again when it is lost.

An experiment is saved whole, with `PUT /api/projects/:projectId/experiments/:experimentId`: its name, its plan, which is one document (ADR-0013), and the changes to its configs. Each change becomes the next version of its config in the same transaction, and the plan names that version. `apps/api/src/experiments/review-plan.ts` works out the total of trials, the differences and the readiness checks, for the API's answer and for a plan that is not saved yet. `apps/api/src/experiments/presets.ts` holds the five presets and works out what pressing each does to a plan. `apps/api/src/experiments/settings.ts` holds every setting with its reset and its words, and works out from the plan where each value comes from, which values differ from their defaults and which are limitations. `apps/api/src/experiments/find-misfits.ts` says what of a plan the experiment limits do not allow; a plan that is locked is not measured by them again. `apps/api/src/configs/config-difference.ts` is the one place that says what differs between two config versions.

`@goblet/contracts` has an `is` and a `parse` function for each contract and for each of its parts, such as `isStartingFile`, so no part is ever written again by hand.

To change a contract, edit `packages/contracts/schema/contracts.schema.json`, add an example to `packages/contracts/examples` and run `pnpm contracts:generate`. Commit what it writes. Both languages are tested against the same examples. TypeScript imports `@goblet/contracts` (`parseTrialSpec` and the like check a value and give it its type); Python imports `contracts` (`TrialSpec.model_validate_json` and the like). A field with nothing to say is null, never left out.

The grading service takes a `GradeRequest` at `POST /grade` and answers with a `GradeResult`. A check that could not run, such as one with a bad pattern, has the outcome `could_not_run`, and the task is then not passed: the trial ends Failed: awaiting diagnosis (ADR-0011). A malformed request gets status 422 with each field at fault.

It also compares the configs of an experiment with its baseline: `POST /compare` takes a `ComparisonRequest`, the trial results of every config on the same tasks with the planned comparisons and the analysis settings, and answers with a `ComparisonResult`. Each comparison has its verdict, its interval, its raw and Holm-corrected p-value, the change on each task, the other tasks as one line, the tasks left out, and the same figures for each group of tasks the caller names. No verdict names every rule that stopped it and what would fix it. Beside the comparisons each config has figures of its own, over all its tasks and on each group: its pass rate, and what its trials cost and took, each with an interval. That pass rate is the mean over the tasks, main and other, with more than half of that config's trials scored, and on a group it comes with its change from the baseline's. The method is the Verdict method in `docs/prd/rules.md`, steps 3 to 10. The same request with the same seed gives the same result. Defaults, such as at most 5% of trials not scored, are the caller's to send. Nothing calls it yet.

And it plans the size of an experiment: `POST /sample-size` takes a `SampleSizeRequest`, the plan's main tasks, trials, configs and comparisons with the two pass rates to tell apart, and answers with a `SampleSizeResult`. `simulated` is the answer: the fewest main tasks with which 80% of 1,500 simulated runs find the gap, by the same permutation test at the strictest step of the Holm method, and never fewer than the 10 a verdict needs. It tries up to 2,000 tasks. When the plan has too few, it names the smallest gap they could detect; from a baseline near 100% that can be a fall, because a rise has no room. In each simulated run a task's pass rates vary around the two asked for, as far as pass rates between 0% and 100% can. `approximation` holds the formulas of `docs/prd/run-size.md`, whose answer is somewhat different: they let pass rates pass 100%. Another seed moves the tasks required by a few percent. An answer takes about two seconds. Nothing calls it yet.

And it checks the comparison itself, on simulated results where the right answer is known: `POST /statistical-calibration` takes a `StatisticalCalibrationRequest`, the design of an experiment with the true effects to try, and answers with a `StatisticalCalibrationResult`. For each effect it says how often each verdict came up, how often a comparison with no true difference was called better or worse, and how often the interval held the true difference. Every simulated run goes through the same code as `POST /compare`, the rules that stop a verdict included, so a design with fewer than 10 main tasks gets No verdict every time. The first comparison has the effect and the config of every other one has the baseline's true pass rate. The interval errs on the wide side when tasks hardly differ in how much they change: with 12 main tasks of 5 trials that all change alike, a 95% interval holds the true difference in about 99% of the runs. With few main tasks that differ much and many trials it falls a little short, at about 93% with 10 main tasks of 50 trials and a variation of 0.3. An answer uses every processor it can get, and its time grows with main tasks x comparisons x effects x runs: 12 main tasks, three comparisons, four effects and 1,500 runs take about 40 seconds on 12 processors. It runs in a process of its own, because a pattern check of `POST /grade` counts the processor time of the whole process and would otherwise be stopped too early. The orchestrator calls it for each locked experiment ([Experiments](#experiments)).

Each test seam in `docs/agents/workflow.md` has a first test to copy: `apps/api/test/status.test.ts`, `python/grading/tests/test_grade.py` and `e2e/tests/status.spec.ts`. `e2e/clean-clone` starts the platform a second way: from a copy of the repo with `.env.example` as its `.env`, as a new user would. The adapter contract has `python/adapter_kit/tests/test_adapters.py`.

## Experiments

### Plan and run an experiment

For a first run without a model key, use a test installation with `CANNED_MODEL=1` and `TEST_TASKS=1` in `.env` before [starting the platform](#start). This adds the second model entry, configs and tasks for the example below. The ordinary sample project alone has only one config.

1. As an Engineer or admin, open **Experiments**, enter a name and choose **New experiment**. A draft runs no trials.
2. Under **Agents**, select **Shop assistant**. Choose **Model comparison** under **Preset comparison**. Check that the baseline is House config and that Second model differs only in the model. In **Expected outcome**, write the hypothesis, for example “The second model recalls more orders.”
3. Keep the 12 Recall tasks as main tasks and set **Trials per main task** to 1. This gives 24 trials across the two configs. For your own question, use **Sample size** to compare the pass rates you want to distinguish and save your choice with its reason. Other tasks check for regressions and do not decide the verdict.
4. Review **Cost estimate** for the calculation and duration. Enter a spending cap of 1,000,000 tokens for this example. For a dollar cap, supply any missing input and output prices per million tokens. Unknown cost never means zero.
5. Review **Settings** before starting. Changes apply to this experiment. Changing a config requires a reason and creates a version on save. An admin sets platform-wide bounds under **Project settings → Experiment limits**. A refusal names the limit and who set it.
6. Choose **Save draft**, resolve any missing items in **Readiness checks**, then **Lock plan and run**. The lock fixes the versions, hypothesis and analysis. Refresh **Run** to see counts, budget and events until Completed. If the spending cap pauses the experiment, raise it above spend in the same unit to continue.

### Read a verdict

Open **Results** and select a compared config. The scripted example should say **Better**. Ten tasks change from failure to pass and two stay passed, giving +83.3 percentage points. Open **Recall 01, second model only** under **Main tasks**, follow the failed trial to its checks and timeline, then use the experiment results link to return.

Each main task has equal weight. The change subtracts the baseline pass rate from the compared config's rate. Read the interval for the size of the change and the failed trial counts for its practical effect. For example, 95% to 99% means four points and five times fewer failures at the same trial count.

- **Better** and **Worse** give the direction when the paired permutation test's Holm-corrected p-value is below the chosen threshold (0.05 at 95% confidence).
- **Inconclusive** shows the largest gap the interval still allows. **Same** requires the whole interval to fit inside a minimum difference set before starting.
- **No verdict** gives a rule and a remedy. For example, at least ten main tasks must remain after excluding tasks with half or fewer trials scored on either side.

**Awaiting diagnosis** counts these failures in the recorded verdict. Choose **Left out** to treat them as unscored, which can itself stop a verdict. The filter also applies on the list, in a task's trials and for exploratory comparisons. Exploratory pairs never get a verdict. Compare the group breakdown, cost, time, tokens and actual spend separately. **Validity** shows statistical calibration and lets you review any differences before repeating the locked versions. To change the question instead, choose **Duplicate** on the list and write a new hypothesis.

### Trial settings in `.env`

`PLATFORM_FAULT_RETRIES`, `TRIAL_TIME_LIMIT_MINUTES`, `TRIAL_PROCESSORS`, `TRIAL_MEMORY_GB` and `TRIAL_DISK_GB` set the starting trial terms. `TRIAL_STOP_GRACE_SECONDS` gives a trial time to stop after its time limit (10 seconds by default). `TRIAL_PROCESSES` bounds the processes in each container. The platform-wide concurrency and proxy pause settings are described below.

### Lock, queue and spending cap

`POST /api/projects/:projectId/experiments/:experimentId/start` locks the plan of a draft and starts its run. It writes one run per config version, numbered within the project, and every trial with its place in the run order, and then the plan takes no more changes. The order goes in rounds: a round holds one trial of every config for the same task and trial number. `apps/api/src/experiments/run-order.ts` shuffles the rounds and the configs within each by the seed, which is stored; sending `{ "seed": ... }` along uses that seed again. A plan that is not ready is refused with the readiness list, and so is one of more than 20,000 trials.

`apps/api/src/experiments/over-limits.ts` says which values of a plan are over an experiment limit. A new value over one is not saved. When an admin lowers a limit, the drafts above it are marked in the list and on their plan and cannot start until the value is changed; a running experiment keeps what it was locked with. Once the run has started, only the spending cap and concurrent trials can change.

Before a start, set a spending cap in dollars or tokens in `plan.execution.spendingCap`. A dollar cap needs a price for each model entry. The plan holds these in `prices`, by entry id, in dollars per million input and output tokens.

`POST /api/projects/:projectId/experiments/:experimentId/copies` makes a draft with the plan of an experiment in any state, whole but for the hypothesis, so a part added to the plan is copied with no change there. `{ "newerTaskVersionIds": [...] }` puts those task versions in place of the earlier ones. `GET .../copy-preview` answers with what the copy would hold, the newest version of each task and what does not fit the limits.

The API returns the estimate with its arithmetic for each config and the total. To recalculate for an unsaved plan, use `estimatePlan` from `@goblet/api/estimate` with the config versions and the draft's `trialAverages`. A version with no usable earlier trials starts at 50,000 input tokens, 10,000 output tokens and 71.25 seconds per trial. The lock keeps the original estimate.

The database holds the order and what has finished; the queue is only the hand-off (ADR-0014). `apps/api/src/orchestrator/dispatcher.ts` puts the next trial on the queue when one of the `CONCURRENT_TRIALS` places is free and the experiment is under its own number of concurrent trials, and completes an experiment when each of its trials has a result. A trial started from a task's page takes a place too, but belongs to no run.

Running experiments take turns: a free place goes to the one that got a place longest ago, as long as it is under its own concurrent trials, which its plan sets (4 by default). While a model call waits on a rate limit, no new trial of an experiment starts on that model; the model gateway says which models those are. The next trial in the run order on another model starts instead. The trial that waits goes on when the wait is over, and the wait does not count against its time limit.

After `PROXY_FAULTS_BEFORE_PAUSE` consecutive attempts end in provider faults (default 3), the experiment pauses. Trials that have retries left wait too. While any experiment is paused for this reason, the orchestrator asks the gateway every `PROXY_CHECK_SECONDS` (default 30) whether the proxy link answers. When it does, the experiment resumes. The event records the time since the first fault. Its owner or an admin can still resume or cancel it by hand.

The run's `budget` gives the current cap, spend and share used. Each recorded call of every attempt counts at its reported cost, or at the plan's prices if only tokens were reported. Missing figures leave the corresponding total unknown. Known spend still counts towards the cap. At the cap no new trial starts. Trials already going finish. `PUT .../spending-cap` with a higher amount in the same unit, above spend so far, resumes a run paused for this reason.

`POST .../pause`, `.../resume` and `.../cancel`, and `PUT .../concurrent-trials`, change an experiment that has started. The API only saves the change with its run event, and the orchestrator reads what is saved:

- After a pause no trial gets its first attempt, not even one that already has a place: starting one checks the state of the experiment under a lock that the pause waits for. A trial that is going ends with its result, retries after platform faults included.
- Resuming goes on in the run order with the trials that have no result.
- Concurrent trials start at 4, the default of the Settings sheet, and go up to the admin's limit. A new number counts from the next start; it stops nothing.
- A cancel marks every trial without a result, and the attempt it has going, as `cancelled` in the same transaction. No result can be saved for them after that. The orchestrator looks about once a second, kills the container of a cancelled attempt, stores the rest of its trace and removes what it had. The change of such a trial's state is published then; that of a cancelled trial with no attempt going is not.

`GET /api/projects/:projectId/experiments/:experimentId` has the lock, the pause with its reason, and the counts, and `.../trials` every trial in the run order, with its state and when its first attempt started. `.../run-events` has its run events, in order (`apps/api/src/experiments/run-event.schema.ts`). Rate-limit waits on one model that overlap are one event, with the number of trials that waited. None of these says how many trials passed.

Locking a plan also saves the design to calibrate: its main tasks, trials per main task and planned comparisons, its confidence level and its seed, with the effects of the simulated power table in `docs/prd/run-size.md`, every task at the stated pass rates (`apps/api/src/experiments/statistical-calibration.ts`). `apps/api/src/orchestrator/statistical-calibrator.ts` has the grading service work these out one at a time, beside the trials, and stores each answer once. Those still to do it reads from the database. While the grading service is not reachable it tries again every 5 seconds, and after a calibration that failed on the way, a minute later. `.../statistical-calibration` says how far it is: `waiting`, `not_reachable`, `too_large` for a design the grading service does not take, or `worked_out` with the request and the answer. The Validity tab shows it.

## Trials

The orchestrator (`apps/api/src/orchestrator`) takes trials from the queue and is the only service that reaches Docker, through `docker-proxy`, which lets it touch only this platform's trials. Each attempt of a trial gets:

- a network of its own, which only its container, the model gateway and, if its network policy needs it, the egress proxy join. The machine has no address on it, or a trial could reach every port the machine publishes;
- a token at the model gateway;
- a container with limits on processors, memory, disk, processes and time, no capabilities and a read-only root. It can write only to the workspace and the harness home.

The time limit, the processors, the memory, the disk and the number of retries are the trial's terms. They are saved with the trial when it is made, its page shows them, and the orchestrator reads them from there. A trial of an experiment gets the execution settings of its locked plan, and one started from a task's page the platform defaults, which `.env.example` has. A trial made before terms were kept has none: its page shows none, and if it still has to run it runs under the defaults of that moment.

When the container has ended, its trace and output are saved. A runner that was killed saved no output, so the orchestrator then takes the changed files from the workspace, and the final answer from the trace. After that the container, the token, the rule at the egress proxy and the network are removed. What a failed removal leaves is removed before the next trial and at the next start.

Memory, processors and processes are limited by the kernel. Docker cannot limit the size of a volume on every machine, so the disk limit is kept in two ways: no single file can pass it, and the orchestrator adds up all files about once a second and kills a container that is over. A trial can therefore go over for a moment by writing many files.

An attempt's result is the first of these that fits:

| What happened | Result | State |
| ------------- | ------ | ----- |
| A model call ended in a provider fault | Not scored: provider fault | Fault |
| Something in the container was killed at the memory limit, or the disk limit was reached | Failed: broke its own container | Fault |
| The time limit passed, without the time the gateway waited on rate limits | Failed: out of steps, tokens or time | Timed out, then Graded |
| The gateway marked a budget as passed, or exit code 10 | Failed: out of steps, tokens or time | Completed, then Graded |
| The model refused the last call, or it did not fit the context | Failed: model refused or ran out of context | Completed |
| Exit code 20 | Failed: harness crash | Fault |
| Exit code 0 | Left to grading: Passed, Failed: wrong result, or Failed: awaiting diagnosis | Completed, then Graded |
| Anything else, and any failure of Docker or the gateway itself | Not scored: container fault | Fault |

A result that is not scored adds a new attempt to the same trial, up to as many times as its terms allow: three by default.

Each model call in a trace also has a row of its own, `ModelCall`, for sums and filters; the trace event is the evidence (ADR-0012). A trial in the API has `totals`, its model calls, tokens and cost over every attempt, and each attempt has its own. The calls of all but the last attempt are the trial's retries. A figure is null, and the page says Unknown, when a call did not report it. A call refused over a budget never reached the model, so it counts as a call that used nothing.

Once the container is removed, the orchestrator sends the checks, the final answer and the files of a trial that finished or reached a limit to the grading service. The files are the whole workspace as the agent left it, unchanged starting files included. A trial that reached a limit stays failed whatever its checks say. No other ending is graded.

The platform never says why a trial failed when it cannot know (ADR-0011). When a check could not run, the trial ends Failed: awaiting diagnosis, with the grader's own error as the reason. While the grading service gives no grade, the trial stays Completed or Timed out with its output kept and no result, and only the grading is tried again: as many times as the trial's terms allow retries, after 5 seconds and then twice as long each time, up to a minute. After the last try the trial ends Failed: awaiting diagnosis too, with that error as the reason and no check results. One that reached a limit keeps that result, and its reason also says that it was not graded.

The orchestrator can be stopped or killed at any time. Trials go on without it, and the next one takes them up within about 15 seconds. An attempt whose container is gone, or whose model gateway started again too, as when the whole stack is stopped, ends Not scored: container fault, and the trial gets a new attempt if its terms allow one. An experiment carries on with the trials that have no result yet. For the same reason `docker compose down` leaves trials that are still running, so let them end first. To remove them by hand:

```sh
docker ps --all --quiet --filter label=goblet.platform=goblet-of-fire | xargs docker rm --force --volumes
docker network ls --quiet --filter label=goblet.platform=goblet-of-fire | xargs docker network rm
```

`apps/api/test/orchestrator.test.ts` starts the whole platform from the Compose file and runs real trials. `apps/api/test/interrupted.test.ts` kills the orchestrator, and stops and rebuilds the whole stack, in the middle of an experiment. To run them alone, with the tests of experiments, of network policies and of model calls: `pnpm --filter @goblet/api exec vitest run --project trials`.

### Network policies

A trial runs under the network policy its task version states (ADR-0007). The trial shows the policy, and under Limited the domains. In an experiment a Limited task reaches only those of its domains that are in the experiment's outside addresses, which come from the admin's list and start empty: a plan with a task that needs another domain cannot start. A task requiring Internet needs every public address, so only a standalone trial can run it. A result under Limited or Internet is less repeatable.

| Policy | What the container reaches |
| ------ | -------------------------- |
| No internet | The model gateway's chat interface. The egress proxy is not on its network |
| Limited | That, and through the egress proxy the domains the task version lists, by exact name |
| Internet | That, and through the egress proxy any public address |

- **The network has no other way out.** It is internal, and the machine has no address on it. No two trials share one, so no trial reaches another.
- **The orchestrator decides.** For Limited and Internet it joins the egress proxy to the trial's network and sets a rule there before the container starts. If it cannot, the container is not started and the attempt is Not scored: container fault. It does this over the egress control network, which nothing else joins.
- **The egress proxy enforces.** It knows a trial by the network a request comes on. It looks each name up itself and connects only to a public address, so the machine, the platform's services, other trials and private networks are refused under every policy, whatever name leads there. It is never on the platform's control network.
- **The harness does not know.** The container gets the usual `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`. Model calls go straight to the gateway. A program that ignores these settings reaches nothing.

The proxy cannot find out by itself which public addresses belong to this machine. It refuses the host in `PUBLIC_URL`; name any others in `EGRESS_REFUSED_ADDRESSES`.

Each attempt of a trial in the API has `networkUse`: what it asked the egress proxy for, when, and whether that was allowed. `apps/egress-proxy/README.md` has the details.

`apps/api/test/network-policies.test.ts` tries each policy with real trials and stand-in sites. It does not use the internet.

## Harnesses

A trial container runs `python -m runner`, which runs the one harness in its image. Whoever starts it copies the trial spec to `/home/agent/trial-spec.json` first. The runner prints trace events on standard output and its log on standard error, writes the trial output (`TrialOutput` in the contracts) to `/home/agent/trial-output.json`, and ends with one of these codes:

| Code | Ending |
| ---- | ------ |
| 0    | The harness finished |
| 10   | A budget was reached |
| 20   | An error of the harness or the provider. The error event says which |
| 143  | It was sent a stop signal. It ends within about 4 seconds |
| Other | The container failed |

The container needs no root and no writable root file system: only `/home/agent` (the harness home) and `/workspace`, both volumes of the image.

To run the adapter test kit, which builds the images and starts the canned model in place of the model gateway:

```sh
uv run --directory python pytest adapter_kit                 # every harness
uv run --directory python pytest adapter_kit --harness NAME  # one
```

`docker compose up` builds an image for each version in every harness manifest. The repository is `IMAGE-VERSION`, with unsupported version characters replaced by `-`. The newest also keeps the name `IMAGE` for existing configs. No file lists the harnesses. Compose runs `python/runner/build-images` for this on your machine, not in a container, so no service gets a way to Docker. To build them without starting the platform, or to see why one does not build:

```sh
python/runner/build-images local       # every harness, with the tag local
python/runner/build-images local NAME  # one
```

To add a harness, add one folder, `python/harnesses/NAME`, and edit nothing else. A test in the kit does this with a copy of a harness, and fails if any other file had to change. The folder holds:

- `manifest.json`: its folder `name`, newest `version`, base `image` and optionally an array of older releases in `other_versions`. Only the harness for the sample config has `default: true`.
- `capabilities.json` holds one adapter entry in `docs/reference/capability-map/capability.schema.json`. List all the releases under `harness_versions` and declare every setting, including reasons for missing ones.
- `adapter.py`: a class `Adapter(HarnessAdapter)` with every operation in `python/runner/src/runner/adapter.py`.
- `Dockerfile`: `FROM runner`, the harness installed at `ARG HARNESS_VERSION`, and the manifest and adapter in `/app/harnesses/NAME`.
- `scripts/NAME-*.json`: canned-model scripts that name its tools (`apps/canned-model/README.md`). The kit needs three: `NAME-plant` writes "planted in the workspace" and a new line to `planted.txt`, and a memory to the harness home; `NAME-wait` runs a tool for an hour; `NAME-crash` ends the harness's own process.
- `test-tasks.json`, if tests of trials need this harness's own tools: tasks that `TEST_TASKS=1` adds, each with a name and what its version holds (`taskContentSchema` in `apps/api/src/tasks/task-content.ts`).
- `tests/`, if it needs any: what only this harness can show.

Run the full kit for the folder and commit its generated `kit-results.json` with the adapter. Each version needs a pass to be offered in a config. Restart with `docker compose up --build` to register the new folder or a new release. Removing a build in the API makes it unavailable. Installing it again requires that its release still ships with the harness folder.

The API, the orchestrator, the model gateway, the canned model, the contracts, the runner and the kit never name a harness, nor do the files that build, start and test the platform. A test fails if one does.

## Versions

What is installed, from the lockfiles and the pinned images. The spec names a version for the first six; none differs.

| Item         | Spec | Installed | Note                                           |
| ------------ | ---- | --------- | ---------------------------------------------- |
| Node.js      | 26   | 26.15.1   | In the images. Development accepts any 26      |
| NestJS       | 12   | 12.7.6    |                                                |
| PostgreSQL   | 18   | 18.7      |                                                |
| Prisma       | 7    | 7.10.1    |                                                |
| Vue          | 3.5  | 3.5.48    |                                                |
| Vite         | 8    | 8.4.6     |                                                |
| TypeScript   |      | 6.0.3     | 7 is out, but typescript-eslint 8.77 supports only versions below 6.1 |
| pnpm         |      | 11.0.4    |                                                |
| Vue Router   |      | 5.7.7     |                                                |
| TanStack Query |    | 5.108.10  |                                                |
| Pinia        |      | 4.1.1     | Holds an unsaved plan. Server data stays in TanStack Query |
| BullMQ       |      | 6.9.1     | 6.9.2 is out, but too new for pnpm's release-age rule |
| ioredis      |      | 6.2.0     |                                                |
| tar-stream   |      | 3.3.0     | Docker takes and gives files as tar archives   |
| Zod          |      | 4.6.7     |                                                |
| cookie       |      | 2.0.2     |                                                |
| zxcvbn-ts    |      | 4.2.0     | `language-common`, only for its list of common passwords |
| Vitest       |      | 5.1.2     |                                                |
| Playwright   |      | 1.66.1    |                                                |
| Python       |      | 3.14.11   |                                                |
| uv           |      | 0.14.0    |                                                |
| FastAPI      |      | 0.168.5   |                                                |
| Pi           |      | 1.11.0    | `@earendil-works/pi-coding-agent`, from its manifest. 1.12.0 was one day old |
| Pydantic     |      | 2.14.4    |                                                |
| NumPy        |      | 2.5.5     | The resamples and the permutation test of a comparison, and the simulated runs of the planner and the statistical calibration |
| regex        |      | 2026.12.10 | Runs a check's pattern: unlike `re`, it can stop one that takes too long |
| Ajv          |      | 8.20.0    |                                                |
| json-schema-to-typescript | | 16.0.0 | 17 is out, but too new for pnpm's release-age rule |
| datamodel-code-generator | | 0.117.0 |                                             |
| Ruff         |      | 0.17.8    |                                                |
| Pyright      |      | 1.1.414   |                                                |
| pytest       |      | 9.2.0     |                                                |
| Redis        |      | 8.12.2    |                                                |
| Caddy        |      | 2.11.9    |                                                |
| Mailpit      |      | 1.35.1    |                                                |
| socket-proxy |      | 1.14.0    | `wollomatic/socket-proxy`, pinned by digest    |

### Email

Open [the local Mailpit inbox](http://127.0.0.1:8025) on the host to read confirmations, invitations, resets and notifications. Change `INBOX_PORT` in `.env` to move it. Anyone on the host can read the links. Set a mail server before inviting real users. To save its password, set `SECRETS_KEY` to the output of `openssl rand -hex 32` and keep the key private and stable across restarts.

## Adding a task

Create a folder named `SUM-01` under `tasks/`. In it, save this as `task.yaml`.

```yaml
key: SUM-01
name: Add three amounts
agent: File analyst
tags: { focus: Arithmetic, measures: control }
review_mode: none
network: { policy: no_internet }
limits: { steps: 2, minutes: 1, memory_gb: 1 }
checks:
  - { name: Total, type: final_answer_equals, expected: "The total is 42." }
```

Write `Add 12, 9 and 21. Reply exactly “The total is N.” with N replaced by the sum.` in
`prompt.md` and `The total is 42.` in `solution/answer.md`. Use an agent name in the project.
For file tasks put starting files in `files/`, solution files in `solution/files/` and paths
to delete in `solution/removed.txt`, one per line. A `unit_tests` check names files relative
to `graders/` in `test_files`, for example `[test_sum.py]`, with `command: pytest -q`.

With an admin session in the sample project, use these routes under `/api/projects/<projectId>`.

1. POST to `task-imports/shipped`. Alternatively POST multipart files with filenames such as
   `SUM-01/prompt.md`, or a ZIP containing the folder, to `task-imports`. Use UTF-8 text,
   at most 1024 files and 10 MiB in total. Read the draft's `taskId` and `basedOnVersionId`.
2. POST `{"note":"First version","basedOnVersionId":null}` to `tasks/<taskId>/versions`
   (use the returned base on reimport). Read `versionId`.
3. POST to `task-versions/<versionId>/validation` and GET the same path until the state is
   `passed`. POST to `task-versions/<versionId>/ready`. This example uses no review.
4. GET `configs` and POST `{"taskVersionId":"<versionId>","configVersionId":"<config versionId>"}`
   to `trials`. GET `trials/<id>` to read the result. To include the task in new experiments,
   preview `task-sets/<projectId>/changes` and POST a note to `task-sets/<projectId>/versions`.
