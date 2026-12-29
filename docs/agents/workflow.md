# Build workflow

How work moves in this repo. It follows Matt Pocock's skills in `.claude/skills`.

1. **Grill.** Open decisions are settled with `/grill-with-docs`. Terms go into `GLOSSARY.md`, hard-to-reverse decisions into `docs/adr/`.
2. **Spec.** One spec per milestone, published as a GitHub issue with `/to-spec`.
3. **Tickets.** Each spec is cut into vertical slices with `/to-tickets`. Each ticket is a sub-issue of its spec and names its blockers.
4. **Implement.** `/implement-spec` on the integration branch `build/v1`. Each ticket goes to a fresh Opus agent in its own worktree, using the `tdd` skill.
5. **Review.** A Fable agent reviews every ticket with the `code-review` skill (Standards and Spec, reported separately) before it merges into `build/v1`, and again over the whole milestone.
6. **Merge to main.** Only the repository owner merges `build/v1` into `main`.

### Schedule from 2026-12-27

The owner set a 24-hour limit for milestones 2 to 8. It changes steps 3 to 5 for the rest of the build:

- Work is cut into chunks of related features, not vertical slices. A backend chunk covers the data, the API and the services, tested at their seams. The frontend chunk that follows it covers its screens and their browser flows. Each chunk is one issue, or takes over existing ones.
- Backend chunks go first, several at once. A frontend chunk starts when the backend chunks it needs are merged. The features marked Should come after the rest.
- Codex (gpt-6.3-astra) writes the code and fixes it. One Fable agent reviews each chunk on both axes, Standards and Spec, and reports them separately. A chunk gets one turn of fixes; what is left goes to the testing phase.
- Development comes first, then testing, and the two do not mix. While chunks are built, tests are written and not run. The one check is format, lint, types and build, once before a merge. This replaces test-first and "`pnpm check` passes", wherever a document or an issue says so, for the rest of this build.
- Finished chunks merge in batches.
- The testing phase starts when every chunk is merged. It runs every test, reviews each milestone on the running platform, fixes what is found, and repeats until nothing is found, at most four times.

## Milestones

1. One trial end to end.
2. Experiments. Drafts, presets, config versions, sample size and cost estimates lead to a locked plan. The queue rotates between experiments, records shuffled trials and events, respects limits, retries faults and resumes after interruptions. Results show planned verdicts in both awaiting-diagnosis forms, exploratory pairs, groups, task changes, trials, traces and spend. Validity shows statistical calibration and repeat previews. The list supports search and duplication. See the [feature and browser coverage for #52](milestone-2.md).
3. Models, adapters, capability map, both real harnesses, creating and editing configs.
4. Tasks, the unit-test check, rubrics, judge calibration, task review.
5. Versions, trail, run history, reports, export, failure analysis.
6. Chat and API, accounts and email in full, then the Should list.

## Choosing tests

Use Node 26 with the pinned pnpm, run `pnpm install --frozen-lockfile` and `uv sync --directory python`, and install Playwright's Chromium. Docker is required for the services, isolation checks and real harnesses.

| Command | Scope |
|---|---|
| `pnpm test:plan changed origin/build/v1` | Explain the selection without starting a test. The same preview accepts `module results`, `journey reviewer`, a list of parts or `all`. |
| `pnpm test:changed BASE` | Compare the worktree with that commit, including staged, unstaged, deleted and untracked files. The default base is `origin/build/v1`. Use an earlier commit on the integration branch. |
| `pnpm test:module results` | Run this module across seams. Multiple module names are allowed. |
| `pnpm test:journey reviewer` | Run just this role's browser journey. Roles are `admin`, `engineer`, `author`, `reviewer` and `decision-maker`. |
| `pnpm test:part api browser-3` | Run the named parts sequentially. |
| `pnpm test:summary` and `pnpm test:failed` | Show this commit's results and repeat failed selections. Local results live in `.scratch/results`. A focused pass cannot clear a wider failure. Only unchanged, clean commits get records. |
| `pnpm check` | Release check. Run all parts from clean platforms even when a reusable one exists. `pnpm test` runs the same tests without static checks. |

[The selection table](../../tools/test-map.js) assigns files across browser, API and Python. Add an entry when adding a source folder or test. The map test in `checks` checks both directions. A file with several tags runs once. Changed files that reach several modules include the role journeys. Shared sources marked with an asterisk include every module. Unknown paths print a warning and select everything.

| Module | Includes |
|---|---|
| experiments | Plan, presets, settings, limits, run |
| results | Verdicts, failures, trials, validity |
| configs | Model configs, harness configs, skills and seed memory |
| models | Model entries, harnesses, adapters and proxy link |
| tasks | Tasks and grading |
| reviews | Task reviews and judge |
| reports | Reports and change history |
| chat | Chat, Playground and API deployments |
| accounts | Accounts and people |
| platform | Setup, projects, navigation and demo |

The parts are `checks`, `api`, `api-size`, `node`, `python`, `harness`, `trials-1` through `trials-16`, `browser-1` through `browser-7`, `browser-clean` and `journeys`. Expensive experiment runs, result comparisons, the orchestrator, sample validation and browser trial flows have separate parts. The `harness` command groups `harness-kit` (structure, contract and installation) and one part per installed harness, such as `harness-pi`. Each uses the kit's `--harness` selection for every real release and includes that folder's tests. A failed harness can be repeated independently. The clean-clone check follows the README in a temporary copy. The Platform comparison validates the demo recording without modifying it. Only `pnpm --filter @goblet/api record:demo` writes the recording.

On the shared 12-core, 24 GB host use the lead's `gate-parts.sh` with `changed [BASE]`, `module NAME`, `journey ROLE`, part names, `failed`, `summary` or `all`. One part at a time per invocation, up to two Docker parts across invocations and at most three run lanes in total. Trials use the second lane only when at least 12 GB is available and one-minute load is below 9. Database-only API checks and the Node packages use that lane. Browser runs reserve both platform locks because Chrome can lose its connection during another Docker network change. API parts use at most two workers, trials and browser parts one. The gate checks free RAM, disk and load before each part. Shared gate records live in the build folder under `parts` by commit. Check the summary for unrun parts after interruption. The summary separates time waiting for a lane from execution. Each trials part starts clean and restores the seeded database and services before the next file. The interruption part builds and removes its own images.

The browser reporter prints sign-in, explicit waits and remaining test time in milliseconds. API timing rows include the build, startup or reset, sign-in, instrumented polling and remaining time. File totals include shared hooks. Each interval counts once even when waits overlap. The browser build and startup belong to the whole invocation. Python reports call, setup and teardown durations. For an individual run outside the parts, set `GOF_TIMES=1` and use the verbose Vitest reporter.

### Focused reruns

Run one command at a time in the same worktree. On the shared host pass each command through `gate.sh run`.

```sh
pnpm platform:up
pnpm test:reuse browser refusals.spec.ts
pnpm test:reuse trials test/model-calls.test.ts -t 'a trial gives the number'
pnpm platform:down
```

The warm platform has a random Compose project and image tags, ephemeral ports, a canned model, real harnesses and private state in the worktree's Git directory. Each invocation restores the seeded PostgreSQL database, clears Redis and restarts services with in-memory state. The image checks include the base runner and each installed harness folder separately. A new database seed reuses unchanged images. A fresh browser part checks its own trial containers, networks, gateway tokens and egress rules before teardown. Switching to the sample tasks requires a new seed. Stop the platform before removing the worktree. For a fresh run use `pnpm --filter @goblet/e2e exec playwright test refusals.spec.ts` or `pnpm --filter @goblet/api exec vitest run test/model-calls.test.ts -t 'a trial gives the number'`. The browser sign-in helper posts to the API. The admin journey exercises the one-time link and sign-in screen itself.

## Test seams

Tests of behaviour live only at these four seams.

| Seam | Catches | Misses |
|---|---|---|
| API over HTTP, against real PostgreSQL and Redis | Rules, permissions, state changes | How the UI looks |
| Adapter contract: trial spec in, trace events and exit code out | Adapter drift, on every real harness run against the canned model | Model quality |
| Grading service over HTTP, against hand-worked examples | Wrong checks, judge handling, wrong statistics | Judge quality |
| Browser flows (Playwright), one main journey per role | Broken screens and wiring | Slow, so few |

Recorded exceptions, for what no seam can show yet:

- The config change flow in `e2e/tests/experiment-settings.spec.ts` presents a model entry as retired on a later read so the browser can show an unavailable selection without retiring a model shared by the other journeys.

- "a saved version is never changed or removed, not even in the database" (`apps/api/test/trials.test.ts`) tries the change on PostgreSQL itself. No route changes a version. Only the admin item delete transaction may remove its versions, with a transaction-local setting. Direct SQL exercises refusal outside that route. The same exception covers direct update and deletion attempts on ActivityEntry in apps/api/test/email.test.ts.
- "trials queued together each run and end under their own terms" (`apps/api/test/orchestrator.test.ts`) empties the terms of one trial on PostgreSQL itself, to make a trial from before trials had terms. Every route that makes a trial gives it terms, so no request can make one. What the trial then does is read through the API.
- "a trial read while it is graded shows its state and its result of one moment" (`apps/api/test/orchestrator.test.ts`) takes locks on PostgreSQL itself, on the trial's row and on the table of attempts, so that the grade is saved after a read has found the trial and before it comes to the attempts. No request can hold another one open, and without the locks only luck would bring the two together. The test writes nothing: the orchestrator saves the grade, and what the read shows comes through the API. It counts on the orchestrator writing the attempt before the trial, and on the read coming to the trial before its attempts. When either order changes, the test fails.
- "a message that is not valid JSON changes nothing, and the next change is sent at once" (`apps/api/test/orchestrator.test.ts`) publishes a malformed message on the Redis channel `trial-changes`. The orchestrator only sends valid ones, so no trial can show that the API passes over another. It imitates nothing the orchestrator sends and writes no row. What the stream then sends comes from a real trial.
- "a trace is read in its own order, however PostgreSQL keeps it" (`apps/api/test/orchestrator.test.ts`) has PostgreSQL itself put the stored trace events in another order on its disk. The orchestrator stores them in order, so no request can show that a read does not count on that. It changes no row, and the trace is read through the API.
- "the timeline takes every type of event the contract has" (`e2e/tests/trial.spec.ts`) is a browser test, but it adds the contract's example events to the API's answer. No harness reports skill or memory events until milestone 3.
- "No verdict names its rule and the fix, and every verdict and rule has its words" (`e2e/tests/experiment-results.spec.ts`) is a browser test. After a real verdict it gives the page the contract's example results in place of the API's answer, for the cases that would take hundreds of trials, and for a cancelled experiment, which exists from issue #33.
- "the code of a page is asked for again, and a page that stays lost says so", "a card whose read failed is read again on its own" and "a phone keeps the open tab, the account and what a failed read is about in view" (`e2e/tests/navigation.spec.ts`) lose a file of the web app, lengthen the project names in the session and fail one read of an experiment, all in the browser. No request can break the network or the API at the right moment, and a longer name would change the project every other journey uses.
- The Engineer journey in `e2e/tests/chat.spec.ts` restores a real config first. On the next read it adds a retired-model reason to previous versions in the deployment history. This checks the reason and absence of Restore without retiring a model that other browser flows use.
- The Reviewer journey in `e2e/tests/chat.spec.ts` supplies a single HTTP 429 response with a ten-second retry delay, then sends the message through the API. A Reviewer cannot change the agent's shared limits. This checks the retry message without changing those limits or waiting for the minute to expire. `apps/api/test/chat.test.ts` exercises the actual limit on chat messages and API calls.
- "each model call has one row, with the figures of its trace event" and "redeploying the baseline preserves model calls and their trace evidence" (`apps/api/test/model-calls.test.ts`) read the rows from PostgreSQL. The API gives only what they add up to. The trials are real, and the test writes no row.

Checks that are not tests of behaviour are allowed beside the seams, and each kind is named here:

- Structure checks read the source, not behaviour: `python/adapter_kit/tests/test_core.py` (the core names no harness) and `test_language_split.py` (the language split of ADR-0001).
- Contract checks hold the generated types to the schema's examples: `packages/contracts/test/contracts.test.ts` and `python/contracts/tests/test_contracts.py`.
- Test equipment is tested where a fault in it would hide a fault in the product: `python/adapter_kit/tests/test_contract.py` (the kit's own `check()`) and `apps/canned-model/test/smoke.test.ts`.
- Platform checks run against the whole platform but open no browser, because what they show is outside every interface: `e2e/tests/runner-images.spec.ts`, `e2e/tests/left-behind.spec.ts` and "the trials left nothing behind" in `e2e/clean-clone/first-start.spec.ts`.
- Platform checks of what an interruption keeps read everything through the API, but kill, stop and rebuild the platform, which no interface does: `apps/api/test/interrupted.test.ts`. An experiment carries on after its orchestrator is killed; the stack is stopped and started with its volumes kept; its images are rebuilt and the migrations run again. What must read the same afterwards is one list there, `KEPT`. It includes both stored verdict forms with their method and seed, statistical calibration, run order, events and every version of the experiment limits. A ticket that stores something more for an experiment adds it to that list.

## Spending

Automated tests run real harnesses against the canned model and cost nothing. Real model calls during the build are capped at 25 USD in total. The proxy link and key live in `.env`, never in chat, commits or issues.
