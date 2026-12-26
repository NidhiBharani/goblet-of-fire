# Goblet of Fire

An agent evals platform. It compares agent configs (harness x model x settings) over a task set and reports whether one is better, worse or inconclusive, with evidence.

Under construction. See `docs/agents/workflow.md` for how it is being built and `docs/prd/` for what it will do. Today it starts, the first admin can sign in, and it shows whether its own services are reachable.

## Start

You need Docker with Compose.

1. Copy `.env.example` to `.env` and set `POSTGRES_PASSWORD` and `ADMIN_EMAIL`. The file describes every setting.
2. Run `docker compose up`.
3. Open the link that setup wrote for the admin, and set a password. `docker compose logs migrate` shows it. It works once and for 24 hours. If it expires, start the platform again for a new one.

After that, sign in at http://localhost:8080. If the admin loses the link or the password, `docker compose run --rm migrate node dist/setup.js --new-link` writes a new link; setting a password with it ends every session of that account.

To run with no model key, set `CANNED_MODEL=1` in `.env`. The canned model, which gives scripted replies, then starts in place of the proxy link. It is test equipment: its results say nothing about a real model. `apps/canned-model/README.md` describes it.

To call real models, set `PROXY_LINK_URL` and `PROXY_LINK_KEY` in `.env` to your LiteLLM proxy and an ordinary key for it. Only the model gateway holds the key. Without them the platform starts and no model can be called. `apps/gateway/README.md` describes the gateway.

A missing setting stops the start with a message that names it.

## Develop

You need Docker, Node.js 26, pnpm 11 and uv.

```sh
pnpm install
pnpm --filter @goblet/e2e exec playwright install chromium
pnpm check
```

`pnpm check` is the gate: generated contracts up to date, format, lint, types and every test, for TypeScript and Python. It stops at the first failure. It needs no `.env` and no model key. GitHub Actions runs it on every push. `pnpm format` fixes formatting.

| Folder               | What it holds                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| `apps/api`           | The API, and the orchestrator as its second entry point (NestJS)                                |
| `apps/gateway`       | The model gateway (NestJS)                                                                      |
| `apps/canned-model`  | The canned model: scripted replies in place of the proxy link, in tests                         |
| `apps/web`           | The web UI (Vue), served by Caddy, which also passes `/api` to the API                          |
| `packages/contracts` | The JSON Schema contracts between TypeScript and Python, and the TypeScript generated from them |
| `python/contracts`   | The Pydantic models generated from the same contracts                                           |
| `python/grading`     | The grading service (FastAPI)                                                                   |
| `python/runner`      | The runner that will start one harness for one trial                                            |
| `e2e`                | Browser flows against the whole platform (Playwright)                                           |

Every API route names a permission from `docs/prd/permissions.md` with `@Needs`; without one it refuses everyone. A new route also needs its row in `apps/api/test/access.test.ts`, which calls every route as each role.

To change a contract, edit `packages/contracts/schema/contracts.schema.json`, add an example to `packages/contracts/examples` and run `pnpm contracts:generate`. Commit what it writes. Both languages are tested against the same examples. TypeScript imports `@goblet/contracts` (`parseTrialSpec` and the like check a value and give it its type); Python imports `contracts` (`TrialSpec.model_validate_json` and the like). A field with nothing to say is null, never left out.

Each test seam in `docs/agents/workflow.md` has a first test to copy: `apps/api/test/status.test.ts`, `python/grading/tests/test_health.py` and `e2e/tests/status.spec.ts`. The adapter contract gets its test with the first adapter.

## Versions

What is installed, from the lockfiles and the pinned images. The spec names a version for the first six; none differs.

| Item                      | Spec | Installed | Note                                                                  |
| ------------------------- | ---- | --------- | --------------------------------------------------------------------- |
| Node.js                   | 26   | 26.15.1   | In the images. Development accepts any 26                             |
| NestJS                    | 12   | 12.7.6    |                                                                       |
| PostgreSQL                | 18   | 18.7      |                                                                       |
| Prisma                    | 7    | 7.10.1    |                                                                       |
| Vue                       | 3.5  | 3.5.48    |                                                                       |
| Vite                      | 8    | 8.4.6     |                                                                       |
| TypeScript                |      | 6.0.3     | 7 is out, but typescript-eslint 8.77 supports only versions below 6.1 |
| pnpm                      |      | 11.0.4    |                                                                       |
| Vue Router                |      | 5.7.7     |                                                                       |
| TanStack Query            |      | 5.108.10  |                                                                       |
| ioredis                   |      | 6.2.0     |                                                                       |
| Zod                       |      | 4.6.7     |                                                                       |
| cookie                    |      | 2.0.2     |                                                                       |
| zxcvbn-ts                 |      | 4.2.0     | `language-common`, only for its list of common passwords              |
| Vitest                    |      | 5.1.2     |                                                                       |
| Playwright                |      | 1.66.1    |                                                                       |
| Python                    |      | 3.14.11   |                                                                       |
| uv                        |      | 0.14.0    |                                                                       |
| FastAPI                   |      | 0.168.5   |                                                                       |
| Pydantic                  |      | 2.14.4    |                                                                       |
| Ajv                       |      | 8.20.0    |                                                                       |
| json-schema-to-typescript |      | 16.0.0    | 17 is out, but too new for pnpm's release-age rule                    |
| datamodel-code-generator  |      | 0.117.0   |                                                                       |
| Ruff                      |      | 0.17.8    |                                                                       |
| Pyright                   |      | 1.1.414   |                                                                       |
| pytest                    |      | 9.2.0     |                                                                       |
| Redis                     |      | 8.12.2    |                                                                       |
| Caddy                     |      | 2.11.9    |                                                                       |
| Mailpit                   |      | 1.35.1    |                                                                       |
| socket-proxy              |      | 1.14.0    | `wollomatic/socket-proxy`, pinned by digest                           |

Pinia and BullMQ are in the agreed stack and arrive with the first ticket that uses them.
