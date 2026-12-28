# Goblet of Fire

Compare configs on the same tasks. A config combines a harness build, a model entry and settings. Lock a baseline and comparisons before running an experiment, then inspect the verdict, interval and per-task differences. Open a trial to see the trace and the evidence for each mark. A person can investigate failures, record a diagnosis and publish a report.

Read the [design document](docs/design/design-document.md), [known limits](docs/known-limits.md), [cost estimate](docs/cost-estimate.md) and [assumptions](docs/assumptions.md). The examples use scripted replies. No real model or proxy link was verified for these guides.

## Set up

1. Install Git and Docker Engine 28 or later with Buildx and Compose 2.36 or later. Use Linux containers. Allow internet access for image builds. From a shell run

   ```sh
   git clone -b build/v1 https://github.com/NidhiBharani/goblet-of-fire.git
   cd goblet-of-fire
   cp .env.example .env
   ```

2. Edit the private, untracked `.env`. Set `ADMIN_EMAIL` and choose a unique alphanumeric `POSTGRES_PASSWORD` before first start. Pick one model source.

   - **Canned model** — Set `CANNED_MODEL=1`. Leave `PROXY_LINK_URL` and `PROXY_LINK_KEY` empty. Clear any shell overrides. The real harness receives [scripted replies](apps/canned-model/README.md).
   - **Proxy link** — This path can incur charges. Leave `CANNED_MODEL=0`. Set `PROXY_LINK_URL` and `PROXY_LINK_KEY` to the LiteLLM API base reachable from Docker (normally ending in `/v1`, the gateway appends `/chat/completions`) and an ordinary key allowed to use `deepseek-v4-pro`, the name in House config. If the proxy uses a different name, [add that model](#add-a-model) then use **Configs** → **New config** to select that model and a compatible build. Fill **Config name** and **Change note**, **Save version** and use that config for step 5. Keep credentials out of Git and screenshots.

3. For creating or editing configs, check for `kit-results.json` in each harness folder. If absent, install uv and run `uv run --directory python pytest adapter_kit` before building. Read the results as in [Add a harness](#add-a-harness). Setup registers the shipped builds and creates House config separately.
4. Run `docker compose up --build -d` from the repository root. This builds the runners and starts the services in [compose.yaml](compose.yaml). Wait for migrations and setup. Open [sign-in](http://localhost:8080) (change the port if you set `WEB_PORT`). In a private terminal use `docker compose logs migrate` to find the first admin's single-use link. Open it, set a password and sign in with the admin email. The link lasts 24 hours by default (`FIRST_ADMIN_LINK_HOURS`). If it expires unused, bring the stack up again. For recovery use `docker compose run --rm migrate node dist/setup.js --new-link`.
5. In **Sample project**, open **Tasks** → **Total a messy sales file**. Use **House config** and **Start trial**. Watch the status beside the trial number. Read the **Timeline** and **Grader results**. The check expects `The total is 42.`, the canned model's default reply. With a proxy link inspect the actual response and usage. With neither source configured expect a provider fault.
6. Use `docker compose down` to stop and keep data. After changing model source, bring the stack up again. Keep the local installation private. Anyone on the host can read links in the [local inbox](http://127.0.0.1:8025). Set a mail server before inviting real users. To store credentials in Setup, set a private, stable `SECRETS_KEY` as described in [.env.example](.env.example).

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

1. Open **Tasks** → **Import tasks**. Select **Project tasks** or another destination set. Click **Choose folder** and select **SUM-01** itself, or use **Choose ZIP** with the folder inside the archive. Review the keys and draft changes, then choose **Confirm import**. If any file has an error or a key conflicts, fix it and preview again. Nothing is saved until every task is valid. Open the draft named **Add three amounts**.
2. Enter a **Reason for version**, for example “First arithmetic check”, and **Save version**. Choose **Run validation**. The reference answer must pass and the untouched workspace must fail. Once validation passes choose **Mark as ready**. This example needs no review.
3. Open the saved task from **Tasks**, select House config and **Start trial**. Compare the expected and actual final answer under **Total**. Publishing a task set version is a separate step for using it in experiments.

Keys are unique within a set. Repeating an import replaces only your private draft for each matching key in the selected set. A matching key in another set is independent. Saved task versions and published sets stay unchanged. Older folders may contain an `agent` field. The importer ignores it. Choose a profile or **No profile** in the config.

A new Sample project includes 32 published examples in **Project tasks**. Use **Preview sample tasks** to import the examples as drafts into any set.

For a file task see [FIL-01](tasks/FIL-01). Put starting files in `files/`, reference files in `solution/files/` and paths to delete in `solution/removed.txt`, one per line. A `unit_tests` check names files relative to `graders/` in `test_files`.

## Upgrade existing projects

Setup keeps old versions, locked plans, trial profiles, reports, conversations and billed usage. Each task now belongs to one task set. Tasks outside a set go into **Project tasks**. A task shared across sets gets independent copies for future edits. Published snapshots keep their original versions.

New projects start with reusable harness profiles and no standalone Agents. Choose a profile version or **No profile** on each config. If an older draft used several profiles, choose the intended config versions before starting it. A migrated deployment uses the profile recorded at publication. An ambiguous mapping stays disabled until a compatible version is selected.

Custom roles keep the scope of `agent.view` under `deployment.view`. Setup drops `agent.edit` without granting any other permission. `config.live` controls releases, while `api.manage` controls keys and limits. Historical Agent names stay readable in their original project. Agents can no longer be created, edited, copied, archived or deleted.

## Call an API deployment

In **Chat and API** → **Deployments**, choose **API access** for the intended deployment. Use **Create key** and copy the key before closing the dialog. Set `GOBLET_KEY` to that key and `GOBLET_URL` to the full address shown on the page. Keep keys on the server.

```sh
curl "$GOBLET_URL" \
  -H "Authorization: Bearer $GOBLET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"message":"Which tasks can you help with?","session":"orders-1"}'
```

Omit `session` for a single reply. Each response identifies the actual `config.name` and `config.version`. For a returned file, replace the final `/chat` in the address with `/sessions/{session}/files/{path}` and use GET with the same key. Only keys with reply details receive steps and usage.

### Upgrade existing clients

Existing `/api/v1/agents/{slug}/chat` addresses and active keys still work for their migrated API deployment. Remove `config` from requests, even if it matches the selected version. Overrides return HTTP 422 with `config_override` before any work starts.

The new address is `/api/v1/deployments/{deploymentId}/chat`. It stays the same across version changes and restores. A follow-up after a version change returns HTTP 409 with `deployment_changed`. Start a new session. Disabled deployments reject messages, including follow-ups, with `deployment_disabled`. Previously inactive deployments remain disabled until explicitly configured and enabled. Migrated Chat and API deployments retain their shared daily spending limit. Each deployment has its own calls-per-minute limit.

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

## Add a model

1. As admin open **Models** → **Proxy link** → **Test link**. Close the dialog and **Sync models**. Check the last sync time. The following names come from the [canned catalogue](apps/canned-model/src/models.controller.ts). On a real proxy use names your key can access.
2. **Known family** — Open **Review** for `mistral-large-4` (or **Edit** if approved). Check the matched family, real model, limits and reported prices. Review any model-specific overrides. If changing values give a **Reason** and **Save version**. **Approve** the entry if pending.
3. **No matching family** — Choose **Register** for `acme-large-2`. The template includes the reported context window of 8192. Review **Capability JSON**, fill only supported values with their sources and leave unverifiable settings unknown. For this canned exercise set **Max output tokens** to 1024 as a local limit. Give a **Reason**, **Save version**, then **Approve**. A setting left unknown cannot be used in a run. Leave unknown prices blank.
4. Open **Experiments** → **New experiment**, name it and **Create draft**. Choose House config as **Baseline**. Open the experiment's **Settings** and check that the approved entry appears in the baseline's model selector. Select it and review compatibility before saving a config version. No run is needed to check registration.

## Development

Use Node.js 26, pnpm 11, uv and Docker. Run `pnpm install` and `pnpm --filter @goblet/e2e exec playwright install chromium` before the full `pnpm check`. The suite uses real harnesses and a canned model. It requires no proxy credentials. See the [workflow](docs/agents/workflow.md) for test boundaries and the separate development and testing phases.

To change a contract, edit [the schema](packages/contracts/schema/contracts.schema.json), add an example to [the shared examples](packages/contracts/examples) and run `pnpm contracts:generate`. Commit both generated bindings. The [language split check](python/adapter_kit/tests/test_language_split.py) guards the boundary.
