# Goblet of Fire

An agent evals platform. It compares agent configs (harness x model x settings) over a task set and reports whether one is better, worse or inconclusive, with evidence.

Under construction. See `docs/agents/workflow.md` for how it is being built and `docs/prd/` for what it will do. Today it starts, the first admin can sign in, see the sample project's config and task, and start a trial. The trial runs in a container of its own, is graded by its task's checks and ends with one trial result. The page follows the trial as it runs, without being loaded again, and shows its result, what each check found and its whole trace as a timeline. Its output can be read through the API. The platform also shows whether its own services are reachable.

## Start

You need Docker Engine 28 or later with Compose 2.36 or later.

1. Copy `.env.example` to `.env` and set `POSTGRES_PASSWORD` and `ADMIN_EMAIL`. The file describes every setting.
2. Run `docker compose up` in this folder.
3. Open the link that setup wrote for the admin, and set a password. `docker compose logs migrate` shows it. It works once and for 24 hours. If it expires, start the platform again for a new one.

After that, sign in at http://localhost:8080. If the admin loses the link or the password, `docker compose run --rm migrate node dist/setup.js --new-link` writes a new link; setting a password with it ends every session of that account.

To run with no model key, set `CANNED_MODEL=1` in `.env`. The canned model, which gives scripted replies, then starts in place of the proxy link. It is test equipment: its results say nothing about a real model. `apps/canned-model/README.md` describes it.

To call real models, set `PROXY_LINK_URL` and `PROXY_LINK_KEY` in `.env` to your LiteLLM proxy and an ordinary key for it. Only the model gateway holds the key. Without them the platform starts, but no model can be called. `apps/gateway/README.md` describes the gateway.

The first start makes a sample project with one config, on the first harness by name in `python/harnesses`, and one task. A task version states its network policy: No internet, Limited to a list of domains, or Internet. `WIDEST_NETWORK_POLICY` in `.env` sets the widest a trial may have, No internet when left out, and a trial of a task that asks for more is refused. Before you set it to `internet` on a machine that has a public address, name that address in `EGRESS_REFUSED_ADDRESSES` ([Network policies](#network-policies)).

A missing setting stops the start with a message that names it.

## Develop

You need Docker, Node.js 26, pnpm 11 and uv.

```sh
pnpm install
pnpm --filter @goblet/e2e exec playwright install chromium
pnpm check
```

`pnpm check` is the gate: generated contracts up to date, format, lint, types and every test, for TypeScript and Python. It stops at the first failure. It needs no `.env` and no model key. GitHub Actions runs it on every push. `pnpm format` fixes formatting.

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

Every API route names a permission from `docs/prd/permissions.md` with `@Needs`; without one it refuses everyone. A new route also needs its row in `apps/api/test/access.test.ts`, which calls every route as each role.

Two settings are for tests only and off by default. `TEST_ACCOUNTS_PASSWORD` makes accounts for an Engineer and for someone with no role. `TEST_TASKS=1` adds tasks that make a trial end in each way it can, each through the canned-model script its question names. `.env.example` describes both.

Starting a trial puts a job, `{ trialId }`, on the BullMQ queue `trials`. A job can name a trial that no longer exists, when Redis was away as it was started; the orchestrator passes over it. Every change of a trial's state is published on the Redis channel `trial-changes` as `{ trialId, state }`, and each time its trace grows, `{ trialId }` on `trace-changes`.

`GET /api/projects/:projectId/trials/:trialId/progress` is a stream of server-sent events for a screen that shows the trial. The first message says where the trial is, and each later one that this has changed: its state, its result, its last attempt and how many trace events that has. The screen then reads the trial itself again. Redis only says when to look; what is sent comes from PostgreSQL, which is also looked at every 5 seconds. When nothing has changed an event of the type `unchanged` is sent, so a silent stream is a broken one. The stream ends with the trial's result. `apps/web/src/api/use-changes.ts` follows it and connects again when it is lost.

To change a contract, edit `packages/contracts/schema/contracts.schema.json`, add an example to `packages/contracts/examples` and run `pnpm contracts:generate`. Commit what it writes. Both languages are tested against the same examples. TypeScript imports `@goblet/contracts` (`parseTrialSpec` and the like check a value and give it its type); Python imports `contracts` (`TrialSpec.model_validate_json` and the like). A field with nothing to say is null, never left out.

The grading service takes a `GradeRequest` at `POST /grade` and answers with a `GradeResult`. A check that could not run, such as one with a bad pattern, has the outcome `could_not_run`, and the task is then not passed. A malformed request gets status 422 with each field at fault.

Each test seam in `docs/agents/workflow.md` has a first test to copy: `apps/api/test/status.test.ts`, `python/grading/tests/test_grade.py` and `e2e/tests/status.spec.ts`. The adapter contract has `python/adapter_kit/tests/test_adapters.py`.

## Trials

The orchestrator (`apps/api/src/orchestrator`) takes trials from the queue and is the only service that reaches Docker, through `docker-proxy`, which lets it touch only this platform's trials. Each attempt of a trial gets:

- a network of its own, which only its container, the model gateway and, if its network policy needs it, the egress proxy join. The machine has no address on it, or a trial could reach every port the machine publishes;
- a token at the model gateway;
- a container with limits on processors, memory, disk, processes and time, no capabilities and a read-only root. It can write only to the workspace and the harness home.

`.env.example` has the limits. When the container has ended, its trace and output are saved. A runner that was killed saved no output, so the orchestrator then takes the changed files from the workspace, and the final answer from the trace. After that the container, the token, the rule at the egress proxy and the network are removed. What a failed removal leaves is removed before the next trial and at the next start.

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
| Exit code 0 | Left to grading: Passed, or Failed: wrong result | Completed, then Graded |
| Anything else, and any failure of Docker or the gateway itself | Not scored: container fault | Fault |

A result that is not scored adds a new attempt to the same trial, up to three times.

Once the container is removed, the orchestrator sends the checks, the final answer and the files of a trial that finished or reached a limit to the grading service. The files are the whole workspace as the agent left it, unchanged starting files included. A trial that reached a limit stays failed whatever its checks say. No other ending is graded. While there is no grade to be had, the trial stays Completed or Timed out with its output kept and no result, and only the grading is tried again, about every 5 seconds.

The orchestrator can be stopped or killed at any time. Trials go on without it, and the next one takes them up within about 15 seconds. For the same reason `docker compose down` leaves trials that are still running, so let them end first. To remove them by hand:

```sh
docker ps --all --quiet --filter label=goblet.platform=goblet-of-fire | xargs docker rm --force --volumes
docker network ls --quiet --filter label=goblet.platform=goblet-of-fire | xargs docker network rm
```

`apps/api/test/orchestrator.test.ts` starts the whole platform from the Compose file and runs real trials. To run it alone, with the tests of network policies: `pnpm --filter @goblet/api exec vitest run --project trials`.

### Network policies

A trial runs under the network policy its task version states (ADR-0007). The trial shows the policy, and under Limited the domains. A result under Limited or Internet is less repeatable.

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

`docker compose up` builds the runner image of every folder in `python/harnesses` that has a manifest, under the image name in it. No file lists the harnesses. Compose runs `python/runner/build-images` for this on your machine, not in a container, so no service gets a way to Docker. To build them without starting the platform, or to see why one does not build:

```sh
python/runner/build-images local       # every harness, with the tag local
python/runner/build-images local NAME  # one
```

To add a harness, add one folder, `python/harnesses/NAME`, and edit nothing else. A test in the kit does this with a copy of a harness, and fails if any other file had to change. The folder holds:

- `manifest.json`: its name, exact version and image. The only place these are typed.
- `adapter.py`: a class `Adapter(HarnessAdapter)` with every operation in `python/runner/src/runner/adapter.py`.
- `Dockerfile`: `FROM runner`, the harness at the manifest's version, and the manifest and adapter in `/app/harnesses/NAME`.
- `scripts/NAME-*.json`: canned-model scripts that name its tools (`apps/canned-model/README.md`). The kit needs three: `NAME-plant` writes "planted in the workspace" and a new line to `planted.txt`, and a memory to the harness home; `NAME-wait` runs a tool for an hour; `NAME-crash` ends the harness's own process.
- `test-tasks.json`, if tests of trials need this harness's own tools: tasks that `TEST_TASKS=1` adds, each with a name and what its version holds (`taskContentSchema` in `apps/api/src/tasks/task-content.ts`).
- `tests/`, if it needs any: what only this harness can show.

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

Pinia is in the agreed stack and arrives with the first ticket that uses it.
