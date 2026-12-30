<p align="center"><img src="docs/assets/goblet-of-fire.svg" width="54" alt=""></p>
<h1 align="center">Goblet of Fire</h1>
<p align="center"><strong>Did changing the agent improve the result?</strong><br>Compare model and harness versions on the same tasks. Trace each verdict back to the work.</p>
<p align="center"><a href="#set-up">Quickstart</a> · <a href="docs/README.md">Wiki</a> · <a href="docs/design/design-document.md">Design</a> · <a href="docs/wiki/methods.md">Statistics</a> · <a href="docs/known-limits.md">Limits</a> · <a href="LICENSE">AGPL v3</a></p>

[![A recorded experiment comparing two scripted replies on ten tasks](docs/assets/demo-results.png)](docs/design/design-document.md)

**Scripted demo.** The two models answer ten recall tasks differently by design. Open **Setup → Open demo experiment → Failed trials** to see exactly where a mark was lost.

## Set up

Git, Docker Engine 28+, Buildx and Compose 2.36+ with Linux containers. Use a fresh database for the [current schema](docs/adr/0016-compose-configs.md).

```sh
git clone https://github.com/NidhiBharani/goblet-of-fire.git
cd goblet-of-fire
install -m 600 .env.example .env
```

Edit [the local settings](.env.example) before starting. Set a unique alphanumeric `POSTGRES_PASSWORD` and your `ADMIN_EMAIL`. Use these values for a local run without model keys.

```dotenv
CANNED_MODEL=1
ALLOW_LIVE_MODEL_CALLS=0
WEB_PORT=127.0.0.1:8080
PUBLIC_URL=http://127.0.0.1:8080
```

```sh
docker compose up --build -d --wait
docker compose logs migrate  # Private, contains the single-use admin link
```

1. Open the link, set a password and [sign in](http://127.0.0.1:8080).
2. **Sample project** starts empty. [Import the arithmetic example](docs/wiki/extend.md#add-a-task), then choose **House model v1** and **House harness v1**.
3. **Start trial**. Expect `The total is 42.` and a passing check. [Inspect the trace](docs/design/design-document.md#read-a-failed-trial).

Stop with `docker compose down`. Volumes persist. [Server setup, recovery and live calls →](docs/wiki/operations.md)

## Add a task

Keep task data outside Git. Create a private folder with `task.yaml`, `prompt.md` and `solution/answer.md`. In **Task Sets → Import tasks**, select the set and folder. Confirm, save a version and validate. The reference must pass and the untouched workspace must fail. Complete review, mark ready and publish a set version.

[Folder format, hidden tests and multiple sessions →](docs/wiki/extend.md#add-a-task)

## Add a harness

Use any language. Put the executable in the runner image and declare its `command` in `python/harnesses/<name>/manifest.json`. Implement [two JSON operations](docs/wiki/process.md), `describe` and `run`. Add capabilities, a Dockerfile and scripts, then pass the kit and rebuild Compose.

```sh
uv run --directory python pytest -q adapter_kit/tests/test_process_adapter.py
```

[JavaScript example](docs/examples/stdio/process/echo) · [Build a second adapter](docs/wiki/extend.md#add-a-harness) · [Hermes](python/harnesses/hermes) · [OpenCode](python/harnesses/opencode) · [Pi](python/harnesses/pi)

## Add a model

As admin, use **Models → Proxy link → Test link → Sync models**. Review or register an entry, check its real model, limits and prices, then save and approve the version. Pin it in **Model Configs → New model config**. Try `acme-large-2` with the canned catalogue.

[Model interface](docs/wiki/extend.md#model-adapter-interface) · [Register an unknown family](docs/wiki/extend.md#add-a-model) · [Pricing](docs/cost-estimate.md)

## Verify changes

Use Node.js 26, pnpm 11, uv and Docker. The [test suite](docs/agents/workflow.md#choosing-tests) uses scripted model responses.

```sh
pnpm install --frozen-lockfile
pnpm --filter @goblet/e2e exec playwright install chromium
pnpm check
```

[CI](.github/workflows/check.yml) · [MCP](docs/reference/mcp.md) · [Oracle decisions](.claude/skills/goblet-oracle-decision/SKILL.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

Copyright © 2026 Nidhi Bharani. Licensed under [AGPL-3.0-only](LICENSE).
