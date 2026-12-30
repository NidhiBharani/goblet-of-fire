# Goblet of Fire

Compare configs on the same tasks. A config pairs one saved model config version with one saved harness config version in the same project. Lock a baseline and comparisons before running an experiment, then inspect the verdict, interval and per-task differences. Open a trial to see the trace and the evidence for each mark. A person can investigate failures, record a diagnosis and publish a report.

Use [Goblet through MCP](docs/reference/mcp.md) for task and rubric editing, review, grading and run analysis. [Oracle review and rubric grading](docs/design/oracle-and-rubrics.md) shows how different replies can pass the same rubric.

Read the [design document](docs/design/design-document.md), [known limits](docs/known-limits.md), [cost estimate](docs/cost-estimate.md) and [assumptions](docs/assumptions.md). The examples use scripted replies. No real model or proxy link was verified for these guides.

## Set up

**Start with a fresh dataset.** The [single PostgreSQL baseline](apps/api/prisma/migrations/20261230000000_baseline/migration.sql) requires a new database. Keep installations using the previous migration history on their own volumes. This release does not convert old configs, profiles, plans, evidence or deployment links. On a shared Docker host, use a new checkout and set a unique `COMPOSE_PROJECT_NAME` and `IMAGE_TAG` in its `.env`, plus unused `WEB_PORT` and `INBOX_PORT` values. See [ADR-0016](docs/adr/0016-compose-configs.md).

1. Install Git and Docker Engine 28 or later with Buildx and Compose 2.36 or later. Use Linux containers. Allow internet access for image builds. From a fresh checkout of this revision, run

   ```sh
   cp .env.example .env
   ```

2. Edit the private, untracked `.env`. Set `ADMIN_EMAIL` and choose a unique alphanumeric `POSTGRES_PASSWORD` before first start. Pick one model source.

   - For the **canned model**, set `CANNED_MODEL=1`. Leave `PROXY_LINK_URL` and `PROXY_LINK_KEY` empty. Clear any shell overrides. The real harness receives [scripted replies](apps/canned-model/README.md).
   - **Live model calls are disabled by default.** Each paid run needs explicit approval. Keep `ALLOW_LIVE_MODEL_CALLS=0` for setup and all automated tests. For an approved live run only, use `CANNED_MODEL=0` and `ALLOW_LIVE_MODEL_CALLS=1`. Restore the disabled setting and recreate the gateway afterwards.
   - **OpenAI Luna** (`gpt-6-luna`, House model) uses the gateway's `OPENAI_API_KEY` with the [Responses API](https://developers.openai.com/api/docs/models/gpt-6-luna). **Mistral 5 Nano** (`mistral-5-nano`) uses `PROXY_LINK_URL` and `PROXY_LINK_KEY`. Use the private environment for credentials. A key alone never enables live calls.

3. For creating or editing configs, check for `kit-results.json` in each harness folder. If absent, install uv and run `uv run --directory python pytest adapter_kit` before building. Read the results as in [Add a harness](#add-a-harness). Setup registers the shipped builds and creates **House model** and **House harness** in the sample project.
4. Run `docker compose up --build -d` from the repository root. This builds the runners and starts the services in [compose.yaml](compose.yaml). Wait for migrations and setup. Open [sign-in](http://localhost:8080) (change the port if you set `WEB_PORT`). In a private terminal use `docker compose logs migrate` to find the first admin's single-use link. Open it, set a password and sign in with the admin email. The link lasts 24 hours by default (`FIRST_ADMIN_LINK_HOURS`). If it expires unused, bring the stack up again. For recovery use `docker compose run --rm migrate node dist/setup.js --new-link`.
5. In **Sample project**, open **Task Sets** → **Total a messy sales file**. Choose **House model v1** and **House harness v1**, then **Start trial**. Watch the status beside the trial number. Read the **Timeline** and **Grader results**. The check expects `The total is 42.`, the canned model's default reply. With a proxy link inspect the actual response and usage. With neither source configured expect a provider fault.
6. Use `docker compose down` to stop and keep data. After changing model source, bring the stack up again. Keep the local installation private. Anyone on the host can read links in the [local inbox](http://127.0.0.1:8025). Set a mail server before inviting real users. To store credentials in Setup, set a private, stable `SECRETS_KEY` as described in [.env.example](.env.example).

## Linux server deployment

Use a checkout of `main` and one private `.env` per deployment. The server needs Node.js 26, pnpm 11, Bash, sudo, Docker Engine, Buildx and Compose as listed above.

1. From the checkout, run `install -m 600 .env.example .env` on first setup only. Set a unique `POSTGRES_PASSWORD`, a stable `SECRETS_KEY` and the admin email. Set `COMPOSE_PROJECT_NAME=goblet`, `WEB_PORT` to the private address and port, and `PUBLIC_URL` to the HTTPS origin. Point the existing reverse proxy at that listener.
2. For storage inside the checkout, set `POSTGRES_DATA=./data/postgres` and `REDIS_DATA=./data/redis` before first start. Keep these paths stable. Switching from existing named volumes requires migrating the data first.
3. Keep `CANNED_MODEL=1` and `ALLOW_LIVE_MODEL_CALLS=0`. The deployment scripts read `OPENAI_API_KEY` from the invoking user's login profile. Leave its field empty in `.env` when using the profile. Never print the expanded Compose configuration.
4. Run `pnpm goblet up -d --build --wait`, then `pnpm goblet access` in a private terminal for the first sign-in link. Use `pnpm goblet status` for service status and `pnpm goblet key` to check key presence without calling a model.

To update, run `git pull --ff-only origin main` followed by `pnpm goblet up -d --build --wait`. Keep `.env` and `data/` private. Never run `git clean -x` in a deployment checkout.

## Add a task

As the sample project's admin, create a new folder `SUM-01` with three UTF-8 files. Use this for `task.yaml`.

```yaml
key: SUM-01
name: Add three amounts
tags: { focus: Arithmetic, measures: control }
review_mode: none
network: { policy: no_internet, allowed_domains: [] }
limits: { steps: 2, minutes: 1, memory_gb: 2 }
reasoning: 12 plus 9 plus 21 equals 42.
checks:
  - { name: Total, type: final_answer_equals, expected: "The total is 42." }
```

- In `prompt.md` write `Add 12, 9 and 21. Reply exactly “The total is N.” with N replaced by the sum.`
- In `solution/answer.md` write `The total is 42.`

1. Open **Task Sets** → **Import tasks**. Select **Project tasks** or another destination set. Click **Choose folder** and select **SUM-01** itself, or use **Choose ZIP** with the folder inside the archive. Review the keys and draft changes, then choose **Confirm import**. If any file has an error or a key conflicts, fix it and preview again. Nothing is saved until every task is valid. Open the draft named **Add three amounts**.
2. Enter a **Reason for version**, for example “First arithmetic check”, and **Save version**. Choose **Run validation**. The reference answer must pass and the untouched workspace must fail. Once validation passes choose **Mark as ready**. This example needs no review.
3. Open the saved task from **Task Sets**, choose **House model v1** and **House harness v1**, then **Start trial**. Compare the expected and actual final answer under **Total**. Publishing a task set version is a separate step for using it in experiments.

Keys are unique within a set. Repeating an import replaces only your private draft for each matching key in the selected set. A matching key in another set is independent. Saved task versions and published sets stay unchanged. Older folders may contain an `agent` field. The importer ignores it. Set instructions in the harness config.

A new Sample project includes 32 published examples in **Project tasks**. Use **Preview sample tasks** to import the examples as drafts into any set.

For a file task see [FIL-01](tasks/FIL-01). Put starting files in `files/`, reference files in `solution/files/` and paths to delete in `solution/removed.txt`, one per line. A `unit_tests` check names files relative to `graders/` in `test_files`.

### Multiple steps in a task folder

For a sequence, replace the single prompt and its checks with a `steps` list in `task.yaml`. See [FIL-05](tasks/FIL-05/task.yaml) for two sessions and [MIX-02](tasks/MIX-02/task.yaml) for a rubric. Each list entry takes a `prompt` or reads `steps/1/prompt.md`, `steps/2/prompt.md` and so on. Use this structure inside each numbered folder.

| Path | Purpose |
| --- | --- |
| `files/` | Files introduced at that step. Root `files/` supplies the initial workspace and every reset. |
| `solution/answer.md`, `solution/files/`, `solution/removed.txt` | Reference reply and file changes for that step |
| `graders/` | Hidden files for a unit test |
| `replies/good/`, `replies/bad/` | Example replies for rubric validation |

Each step needs a reference reply or file change, plus `checks`, `criteria` or both. Start `session` at 1. Keep the number to continue a conversation or increase it by one to start a new one. Set `reset_workspace: true` to replace the workspace. Memory tasks require a reset at each session boundary.

Optional step fields include `weight`, `required`, `stop_on_failure` and `limits` with `steps` (model calls), `tokens` and `minutes`. Set `memory_gb` only under the shared task limits. With an explicit step list, root checks, criteria and solution files assess the whole task. Set `task_weight` for this optional assessment and `overall_pass_mark` for the combined score.

### Bulk editing in Excel

1. In **Task Sets** → **Import tasks**, select a destination set and choose **Download Excel**. The workbook contains your private draft for each task where available, otherwise the latest saved version. An empty set gives a blank template. The download includes reference answers and hidden tests, so keep it private.
2. Keep the four sheet names and headings. Give each **Tasks** row a unique **Task key**. Use that key on **Steps** and number each task's steps from 1. Link **Checks** and **Criteria** to the same key and step number. Leave the step number blank for a whole-task assessment.
3. Use literal values and TRUE or FALSE for switches. Files use JSON arrays such as `[{"path":"input.txt","content":"42"}]`. Domains, paths, removed files and sample replies use arrays of strings. For `file_json_equals`, enter **Expected** as JSON, so `42` and `"42"` remain distinct. Use literal text for other expected replies.
4. Save as `.xlsx` and choose **Choose Excel**. Correct any reported errors and review the tasks to create or drafts to replace. **Confirm import** saves private drafts only. To change an existing task's name, tags or review mode, use the editor.

The upload limit is 10 MiB, including expanded files. Workbooks allow 20,000 rows across all sheets and 32,767 characters per cell. Replace formulas with values before importing.

## Build and compare configs

1. In **Build** → **Model Configs**, select **New model config**. Choose a model entry version and set temperature, thinking effort and the output limit per call. New configs start at 65,536 output tokens where supported. Clear the field for the provider default. Set **Proxy timeout (seconds)** to override the proxy for this model config or leave it empty to inherit. Save with a name and change note. The pin keeps the recorded limits. If the proxy changes the real model behind an alias, check the warning before comparing results.
2. In **Harness Configs**, choose an installed build, enter instructions and select tools, skills, memory and the step and token budgets for a trial. Create or reuse specific skill and seed memory versions here. New projects start with four harness configs and need their first model config. Open a harness config, change the build and select **Save version**. Copies to another project have independent resource histories.
3. Under **Evaluate** → **Experiments**, create a draft. Choose a published task set version, mark the main tasks and set repetitions. **Save draft**, then **Choose combinations**. Select model and harness versions and optional variations. For example, compare no selected skills, A, B and A+B. The variations stay with this experiment. Sharing a saved setup requires explicitly including its matrix settings.
4. **Preview matrix** shows incompatible cells, equivalent selections, trial counts and estimated cost. Filter the matrix, select cells, rows or columns and choose a baseline. Each distinct setup runs once per task and repetition. For example, three models × two harnesses × ten tasks × five repetitions produce 300 trials if all six setups are distinct and valid.
5. Every other run is compared with the baseline. Add comparisons along a dimension or choose **Individual pairs** before **Apply matrix**. These share the same trials and the same multiple-testing correction. Enter the hypothesis and spending cap, save, resolve readiness checks and choose **Lock plan and run**. A locked plan preserves the task versions, source versions and effective settings.
6. In **Results** → **Task matrix**, choose a task and open a cell for its settings, trials and traces. Check the differences before attributing a change to one setting. Exploratory comparisons and shared memory cannot yield a verdict. Editors can use **Save evaluated settings** to create a model config, a harness config or both from what ran.

The matrix supports up to 1,000 generated cells, 10,000 planned comparisons and 20,000 trials. Sample size planning, follow-up planning and statistical calibration support up to 100 comparisons. See the [project API](docs/reference/configs.md) for request fields and access rules.

## Manage project items

Open a config, task, experiment or deployment by name to see its settings and available actions. Editors can change settings on the same page. Locked experiments and historical task snapshots keep their saved evidence. Open a skill or seed memory from the harness editor. Select a saved setup in **New experiment** to manage it.

- **Save version** records your changes without modifying earlier versions. **Rename** changes its display name.
- **Disable** prevents new use while keeping the item available for management. Use **Enable** to resume. Switch or disable a live deployment before disabling one of its dependencies.
- **Archive** hides an item. Find it in **Project settings → Archive and cleanup** and choose **Restore**. Restoring a disabled item leaves it disabled.
- **Delete** permanently removes the item and its versions after confirmation. Dependencies can block deletion even if archived. Admins can delete unused items and empty projects, including their starter library. Setup owners can also delete their own saved setups.

## Try and deploy a pair

In **Playground**, choose both versions and try changes privately. Use **Apply and replay** to repeat messages with the new settings while keeping the original conversation. An editor can save either side as a new version. Existing deployments keep their selected versions.

Open **Chat Deployments** or **API Deployments** and choose **New deployment**. Review the selected versions and limits before enabling it. **Not evaluated** means no experiment in this project has scored these exact settings. A compatible pair can still be released. An unavailable dependency blocks execution until restored or explicitly replaced.

**Switch versions** changes either or both selections for that deployment. **Restore** returns to a previous pair. Other deployments, API keys, the endpoint and usage limits stay unchanged. Signed-in project members with Chat access use **Chat**.

## Call an API deployment

In **API Deployments**, choose **API access** for the intended deployment. Use **Create key** and copy the key before closing the dialog. Set `GOBLET_KEY` to that key and `GOBLET_URL` to the full address shown on the page. Keep keys on the server.

```sh
curl "$GOBLET_URL" \
  -H "Authorization: Bearer $GOBLET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"message":"Which tasks can you help with?","session":"orders-1"}'
```

Send only `message` and an optional `session` to `POST /api/v1/deployments/{deploymentId}/chat`. Omit `session` for a single reply. Configuration overrides in the body or query return HTTP 422 with `config_override`. The response includes `reply`, `session`, `files` and a `config` with `name`, `modelConfigVersionId`, `harnessConfigVersionId`, `harness`, `model` and `memory`. Only keys with reply details receive steps and usage.

After a version switch, a follow-up returns HTTP 409 with `deployment_changed`. Start a new session. Disabled deployments reject messages with `deployment_disabled`. To fetch a returned file, replace the final `/chat` in the address with `/sessions/{session}/files/{path}` and use GET with the same key.

## Add a harness

Use Docker and uv. Work entirely in a new folder under [python/harnesses](python/harnesses). For a discovery exercise, follow [the second adapter example](python/adapter_kit/tests/test_second_adapter.py) with a copy of Hermes called `local-hermes`.

1. Copy `python/harnesses/hermes` to `python/harnesses/local-hermes`. Remove the copy's kit results if present. In its `manifest.json` set `name` to `local-hermes`, `image` to `goblet-runner-local-hermes` and `default` to false. Keep the real release numbers in `version` and `other_versions`. In `capabilities.json` change `name` to `local-hermes` and `label` to `Local Hermes` so you can distinguish the two on Harness adapters. Rename the `hermes-` filename prefix to `local-hermes-` under both `scripts/` and `tests/scripts/`. Keep the actual program and its commands intact.
2. For a different harness, replace the installation in the folder's Dockerfile. Use `FROM runner` for the final stage, install the release selected by `HARNESS_VERSION` and copy the manifest and Python adapter under `/app/harnesses/` in that image. Implement [HarnessAdapter](python/runner/src/runner/adapter.py) as `Adapter` in `adapter.py`. Declare every setting and release in `capabilities.json`. Supply canned scripts using its real tools. The `-plant` script writes “planted in the workspace” plus a newline to `planted.txt` to replace its starting content, `-wait` runs a long tool and `-crash` ends the harness process. Supply a `-profile` script that uses the supplied total skill and answers “Profile applied.” For native memory, `-save-reference` must persist “Reference is blue.” for the second session. See [the kit cases](python/adapter_kit/tests/test_adapters.py).
3. From the repository root run the kit, substituting the folder name if different.

   ```sh
   uv run --directory python pytest adapter_kit --verbose --harness local-hermes --ignore=adapter_kit/tests/test_second_adapter.py
   ```

   The kit builds images and drives the harness against the canned model. Read the failing test name and release for problems with events, files, settings, limits, cancellation or faults. A complete run writes `kit-results.json` in the folder. Each release needs `passed` equal to a positive `total` and an empty `failures` list. Fix failures and rerun the whole kit for that folder. Include its generated results with the adapter.
4. Run `docker compose up --build -d`. Check **Harness adapters** for each release and its kit status. Only installed builds with a pass are offered for new configs. Installing again requires a release already present in the folder.

## Proxy request limits

Admins can change **Models → Proxy link → Request limits**. Leave a field empty to use the deployment default. The values apply to new attempts, chat replies and platform requests. Saving a new key requires `SECRETS_KEY`. Editing limits alone keeps environment credentials in the environment.

| Setting | Environment variable | Default |
|---|---|---|
| Maximum silence per request | `PROVIDER_SILENCE_SECONDS` | 1,800 seconds (30 minutes) |
| Concurrent model requests across a gateway | `PROXY_CONCURRENCY` | 4 |
| Retries for harness requests | `PROVIDER_RETRIES` | 3 |
| First retry delay | `RETRY_WAIT_SECONDS` | 1 second |
| Total wait on rate limits | `RATE_LIMIT_WAIT_SECONDS` | 240 seconds |

An experiment or Playground override takes precedence over the model config, then the saved proxy link, then the environment. Use `default` for timeout in the experiment matrix to inherit the proxy directly. The timeout starts when the request leaves the queue. Each streamed chunk restarts it. Trial and TaskStep deadlines can stop work earlier, including time in the queue. Increase the trial limit (10 minutes by default) separately for longer tasks. Harnesses can impose their own deadlines.

## Add a model

1. As admin open **Models** → **Proxy link** → **Test link**. Close the dialog and **Sync models**. Check the last sync time. The following names come from the [canned catalogue](apps/canned-model/src/models.controller.ts). On a real proxy use names your key can access.
2. For a **known family**, open **Review** for `mistral-large-4` (or **Edit** if approved). Check the matched family, real model, limits and reported prices. Review any model-specific overrides. If changing values give a **Reason** and **Save version**. **Approve** the entry if pending.
3. If there is **no matching family**, choose **Register** for `acme-large-2`. The template includes the reported context window of 8192. Review **Capability JSON**, fill only supported values with their sources and leave unverifiable settings unknown. For this canned exercise set **Max output tokens** to 1024 as a local limit. Give a **Reason**, **Save version**, then **Approve**. A setting left unknown cannot be used in a run. Leave unknown prices blank.
4. Open **Model Configs** → **New model config**. Select the approved **Model entry** and check the **Model entry version**. To use it, fill **Model config name** and **Change note**, then choose **Save version**. No run is needed to check registration.

## Development

Use Node.js 26, pnpm 11, uv and Docker. Run `pnpm install` and `pnpm --filter @goblet/e2e exec playwright install chromium` before the full `pnpm check`. The suite uses real harnesses and a canned model. It requires no proxy credentials. See the [workflow](docs/agents/workflow.md) for test boundaries and the separate development and testing phases.

To change a contract, edit [the schema](packages/contracts/schema/contracts.schema.json), add an example to [the shared examples](packages/contracts/examples) and run `pnpm contracts:generate`. Commit both generated bindings. The [language split check](python/adapter_kit/tests/test_language_split.py) guards the boundary.
