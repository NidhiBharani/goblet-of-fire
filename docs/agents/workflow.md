[Wiki](../README.md) / **Build workflow** · [Domain](domain.md) · [Issues](issue-tracker.md) · [Tests](#choosing-tests) · [Spending](#spending)

# Build workflow

| Step | Responsibility |
| --- | --- |
| Decisions | `/grill-with-docs` settles open questions. Record terms in the [glossary](../../GLOSSARY.md) and hard-to-reverse decisions in [ADRs](../adr/). |
| Specification | `/to-spec` publishes one [GitHub issue](issue-tracker.md) per milestone. |
| Tickets | `/to-tickets` creates vertical slices as sub-issues with named blockers. |
| Implementation | `/implement-spec` targets `build/v1`. A fresh Opus agent works in its own worktree per ticket with `tdd`. |
| Review | Fable runs `code-review` before each ticket merges to `build/v1` and again for the whole milestone. Report **Standards** and **Spec** separately. |
| Release | Only the repository owner merges `build/v1` into `main`. |

<details>
<summary>Owner’s 24-hour schedule for milestones 2–8, set 27 December 2026</summary>

For that build these rules replace ticket slicing, implementation, review and the normal test-first and pre-merge `pnpm check` rules.

| Phase | Rule |
| --- | --- |
| Development | Group related features per issue or reuse existing issues. Parallel backend chunks cover data, API and services. Start screens and browser flows after their dependencies merge. Schedule Should features last. |
| Review | Codex (`gpt-6.3-astra`) implements and fixes. One Fable agent per chunk reports Standards and Spec separately. Allow one fix pass and defer remaining issues to testing. |
| Merge | Write tests during development and run them only in testing. Check format, lint, types and build once before merging in batches. |
| Testing | After all chunks merge, run every test, review each milestone on the running platform and fix findings. Repeat until clean, at most four times. |

</details>

## Milestones

| Number | Scope |
| --- | --- |
| 1 | One end-to-end trial |
| 2 | [Experiments](milestone-2.md), from planning and queue recovery to verdicts, validity and repeats |
| 3 | Models, adapters, capabilities, real harnesses and configs |
| 4 | Tasks, unit tests, rubrics, judge calibration and review |
| 5 | Versions, change history, runs, reports, export and failure analysis |
| 6 | Chat, API, accounts, email and remaining Should features |

## Choosing tests

Use Node 26, the [pinned pnpm](../../package.json), uv and Docker. Install the dependencies and Chromium.

```sh
pnpm install --frozen-lockfile
uv sync --directory eval
pnpm --filter @goblet/e2e exec playwright install chromium
```

| Command | Scope |
| --- | --- |
| `pnpm test:plan changed origin/build/v1` | Preview selection. Also accepts `module results`, `journey reviewer`, named parts or `all`. |
| `pnpm test:changed BASE` | Staged, unstaged, deleted and untracked files against a commit. Defaults to `origin/build/v1`. Use an earlier commit on the integration branch. |
| `pnpm test:module results` | One or more modules across test boundaries. |
| `pnpm test:journey reviewer` | One browser role from `admin`, `engineer`, `author`, `reviewer`, `decision-maker`. |
| `pnpm test:part api browser-3` | Named parts, sequentially. |
| `pnpm test:summary` · `pnpm test:failed` | Inspect results or retry failures. Only unchanged clean commits get records in `.scratch/results`. A focused pass leaves broader failures open. |
| `pnpm check` | All parts on clean platforms, including static checks. `pnpm test` skips static checks. Run it before pushing a commit, because [CI runs only the core](../adr/0022-ci-runs-only-the-core.md). |

The [runner](../../packages/testing/runner.ts) and [Docker fixtures](../../packages/testing/platform.ts) live in `@goblet/testing`. Only test code imports that package. Runtime types and validators stay in [`@goblet/contracts`](../../packages/contracts).

Update [the test map](../../packages/testing/selection.ts) for every new source folder or test. The `checks` part verifies both directions. Multiple tags run a file once. Cross-module changes include role journeys. Shared `*` sources select all modules and unknown paths warn and run everything.

<details>
<summary>Modules, parts and recordings</summary>

| Module | Scope | Module | Scope |
| --- | --- | --- | --- |
| experiments | Plans, presets, settings, limits, execution | results | Verdicts, failures, trials, validity |
| configs | Model and harness configs, skills, seed memory | models | Models, harnesses, adapters, proxy |
| tasks | Tasks and grading | reviews | Task reviews and judge |
| reports | Reports and history | chat | Chat, Playground, API deployments |
| accounts | Accounts and people | platform | Setup, projects, navigation, demo |

Parts include `checks`, `api`, `api-size`, `node`, `eval`, `harness`, `trials-1`–`trials-16`, `browser-1`–`browser-7`, `browser-clean` and `journeys`.

- `harness` runs `harness-kit` plus each installed harness part, such as `harness-pi`. Each part runs all real releases via `--harness` and any pytest files in the folder's `tests/`. Tests in `process/` run in its image build. A harness in any language needs only its [manifest and canned scripts](../wiki/process.md) to get a part.
- Clean-clone checks follow the README in a temporary copy. Platform verifies the recording. Only `pnpm --filter @goblet/api record:demo` writes it.

</details>

### Focused reruns

Run sequentially in one worktree. On the shared host wrap each command in `gate.sh run`. Stop the platform before removing the worktree.

```sh
pnpm platform:up
pnpm test:reuse browser refusals.spec.ts
pnpm test:reuse trials test/model-calls.test.ts -t 'a trial gives the number'
pnpm platform:down
```

Each run restores seeded PostgreSQL, clears Redis and restarts stateful services. The worktree has private Git state, random Compose names and image tags, ephemeral ports, real harnesses and a canned model. A new seed reuses unchanged runner and harness images. Changing `TEST_TASKS` needs a new seed.

<details>
<summary>Fresh runs, shared host limits and timing</summary>

```sh
pnpm --filter @goblet/e2e exec playwright test refusals.spec.ts
pnpm --filter @goblet/api exec vitest run test/model-calls.test.ts -t 'a trial gives the number'
```

| Shared 12-core, 24 GB host | Rules |
| --- | --- |
| Lead’s `gate-parts.sh` | Accepts `changed [BASE]`, `module NAME`, `journey ROLE`, named parts, `failed`, `summary` or `all`. Checks RAM, disk and load before each part. |
| Concurrency | One part per invocation, two Docker parts across invocations, three lanes total. API uses at most two workers. Trials and browser parts use one. |
| Second lane | Database-only API checks and Node packages. Trials require ≥12 GB available and one-minute load below 9. Browsers reserve both platform locks during Docker network changes. |
| Isolation | Each trials part starts clean and restores the seed and services before each file. Interruption tests own their images. Browser parts check containers, networks, gateway tokens and egress rules of trials and chats before teardown. |
| Records | Check the build folder’s `parts` summary by commit for unrun parts after interruptions. Queue and execution times are separate. |
| Timing | Browser and API report sign-in, waits and remaining milliseconds. Browser startup is per invocation. API includes build, startup or reset and polling. File totals include hooks. Overlaps count once. Python separates setup, call and teardown. Use `GOF_TIMES=1` and verbose Vitest outside parts. |

</details>

## Test seams

Behaviour tests use these four boundaries. See the [assertion map](test-splits.md) for individual suites.

| Boundary | Evidence | Limit |
| --- | --- | --- |
| API over HTTP with real PostgreSQL and Redis | Rules, permissions, state transitions | No UI checks |
| Trial spec → real harness → trace and exit code | Adapter compatibility with canned replies | No model quality evidence |
| Grading over HTTP with hand-worked examples | Checks, judge handling, statistics | No judge quality evidence |
| Playwright journey per role | Screen and integration failures | Limited by runtime |

<details>
<summary>Recorded exceptions and platform checks</summary>

| Suite | Special setup |
| --- | --- |
| `experiment-settings.spec.ts`, `chat.spec.ts` | Simulate retired models on later reads to preserve shared fixtures. Chat checks restoration first, then refusal and reason. |
| `chat.spec.ts` | Reviewer receives one 429 with a ten-second delay before a real request. `chat.test.ts` tests actual chat and API limits. |
| `trial.spec.ts`, `experiment-results.spec.ts` | Contract fixtures add every event type and cover uncommon verdicts, rules and cancellation after a real verdict. |
| `navigation.spec.ts` | Browser simulates missing assets, long project names and a failed experiment read. |
| Sign-in | Helpers use the API. The admin journey uses the single-use link and sign-in screen. |
| `experiments.test.ts`, `deployments.test.ts` | Direct SQL adds a publication without a review, and dated model calls to a chat reply. The API shows what follows from them. |
| `trials.test.ts`, `email.test.ts` | Direct SQL checks version and activity immutability. Only admin item deletion can remove versions via a transaction-local setting. |
| `orchestrator.test.ts` | Lock rows to overlap grading and reading. The test relies on attempt-first writes and trial-first reads. Direct SQL adds a rubric test that always fails, which no route can. Other cases reorder physical trace storage and send invalid JSON on Redis `trial-changes`. |
| `model-calls.test.ts` | Compare stored rows and trace events before and after redeployment. The API exposes totals. |

| Additional check | Files and scope |
| --- | --- |
| Structure | `test_core.py` and `test_language_split.py` enforce harness independence and [ADR-0001](../adr/0001-runtime-boundaries.md). |
| Contracts | `contracts.test.ts` and `test_contracts.py` check generated types against examples. |
| Equipment | `test_contract.py` tests the kit’s `check()`. `smoke.test.ts` covers the canned model. |
| Cleanup | `runner-images.spec.ts`, `left-behind.spec.ts` and the clean-clone `first-start.spec.ts` inspect the platform directly. |
| Recovery | `interrupted.test.ts` kills the orchestrator, restarts with volumes, rebuilds and migrates. Compare API readings in `KEPT` for both verdicts, method and seed, calibration, order, events and limit versions. Add new persisted experiment data to `KEPT`. |

</details>

## Spending

**Get explicit user permission for each chargeable live run.** The build cap is **USD 25 total**. Automated tests always use canned responses, even with credentials configured. Keep the proxy link and key in private `.env`, out of chat, logs, commits and issues.
