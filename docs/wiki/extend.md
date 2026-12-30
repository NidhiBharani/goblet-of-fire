[Wiki](../README.md) / [Design](../design/design-document.md) / **Extensions**

# Extend the platform

| Change | Start here | Check |
| --- | --- | --- |
| The work | [Add a task](#add-a-task) | The published set includes the validated version. |
| The agent program | [Add a harness](#add-a-harness) | The release passes its kit and appears in **Harness Configs**. |
| The provider model | [Add a model](#add-a-model) | **Model Configs** lists the approved entry. |

## One model call

```mermaid
sequenceDiagram
    participant H as Harness in runner
    participant G as Model gateway
    participant P as Proxy or provider
    Note over G,P: Provider key stays outside the runner
    H->>G: Messages + attempt token
    alt Invalid token, wrong network or exhausted budget
        G-->>H: Error
    else Request allowed
        G->>P: Request with pinned settings and key
        P-->>G: Reply and available usage
        Note over G: Record the call
        G-->>H: Chat Completions reply
    end
```

A live, non-streaming call from the [harness adapter](#harness-adapter-interface) through the [model gateway](#model-adapter-interface).

> [!TIP]
> Follow the examples as an admin on a fresh [local setup](../../README.md) with `CANNED_MODEL=1` and `ALLOW_LIVE_MODEL_CALLS=0`. Scripted replies test the integration without paying for inference.

## Add a task

Open **Task Sets → New task** to use the editor, or import a private folder. The project starts with an empty task set. Keep prompts, tests and solutions outside version control.

<details>
<summary><strong>Create SUM-01</strong> · Run outside the checkout</summary>

```sh
mkdir -p SUM-01/solution
printf '%s\n' 'Add 12, 9 and 21. Reply exactly "The total is N." with N replaced by the sum.' > SUM-01/prompt.md
printf '%s\n' 'The total is 42.' > SUM-01/solution/answer.md
cat > SUM-01/task.yaml <<'YAML'
key: SUM-01
name: Add three amounts
tags: { focus: Arithmetic, measures: control }
review_mode: none
network: { policy: no_internet, allowed_domains: [] }
limits: { steps: 2, minutes: 1, memory_gb: 2 }
reasoning: 12 plus 9 plus 21 equals 42.
checks:
  - { name: Total, type: final_answer_equals, expected: "The total is 42." }
YAML
```

The folder name must match the key. Reusing a key in the same set can replace your private draft. Saved versions stay intact.

</details>

1. **Import.** Under **Sample project → Task Sets → Import tasks**, choose **Project tasks**, then **Choose folder → SUM-01 → Confirm import**.
2. **Validate.** Open **Add three amounts**, enter a reason and select **Save version → Run validation**. The reference should pass and an untouched workspace should fail.
3. **Try it.** Choose **Mark as ready**. Start a trial with **House model v1** and **House harness v1**. The [default reply](../../apps/canned-model/scripts/default.json) should pass **Total**.
4. **Publish.** Select the set, open **Publish version**, check the included tasks and enter a reason. Choose **Publish** to make the version available to experiments.

<details>
<summary><strong>More task formats</strong> · Files, hidden tests, sessions and rubrics</summary>

| Example | Files and behavior |
| --- | --- |
| **File analysis** | Put starting files in `files/`. Reference edits go in `solution/files/` and deletions in `solution/removed.txt`, one path per line. |
| **Hidden tests** | A `unit_tests` check names a command and `test_files` relative to `graders/`. Keep hidden tests out of the starting files. |
| **Two sessions** | Replace the top-level prompt with a `steps` list. Give each step its own prompt, solution and checks. |
| **Rubric and file checks** | Provide `criteria` with weights and required flags. Good and bad sample replies go under the step's `replies/good/` and `replies/bad/`. |

- Under `steps/1/`, add `prompt.md` and a reference reply or file change in `solution/`. Include a check or criterion in the corresponding YAML item. Repeat for each step.
- Start at session 1. Keep that number to continue a conversation or increment it by one to start a new session.
- Workspace resets are independent. For memory tasks, set `reset_workspace: true` at each session boundary.
- The arithmetic example uses `review_mode: none`. For other modes, complete the configured review workflow.

[Folder parser](../../apps/api/src/tasks/read-folder.ts) · [Validation rules](../../apps/api/src/tasks/versions.ts) · [Import tests](../../apps/api/test/task-imports.test.ts)

</details>

## Add a harness

**Already installed?** Choose a build in **Harness Configs → New harness config**. Set instructions, tools, skills, memory and budgets, then save a named version with a change note.

### Harness adapter interface

| Implementation | Contract |
| --- | --- |
| [Process · any language](process.md) | Declare `command` as an argument array. Read one JSON request on stdin. Write events and one terminal result to stdout. [JavaScript example](../examples/stdio/process/echo) |
| [In-process · Python](../../eval/runner/src/runner/adapter.py) | Omit `command`. Export `Adapter` from `adapter.py` with `prepare`, `run_session`, `cancel`, `report`, `collect` and `clean_up`. |

### Register a new build

Create `eval/harnesses/<name>/`. Discovery reads the manifest. Adding a release requires no shared dispatch code.

| File | Responsibility |
| --- | --- |
| `manifest.json` | Folder name, release, image base and optional executable. Use `other_versions` for older builds. |
| `capabilities.json` | The only declaration of supported settings, who applies them and release-specific limits. [Example](../../eval/harnesses/hermes/capabilities.json) |
| `normalization.json` (optional) | Map release versions or `*` to [settings that execute identically](../../eval/harnesses/opencode/normalization.json). |
| `Dockerfile` | Install `HARNESS_VERSION`. In the final `FROM runner` stage, copy one manifest, its capabilities and its adapter under `/app/harnesses/<name>/`. A process harness has no adapter to copy. Put its source and tests in `process/`. |
| `scripts/` and `tests/scripts/` | The [canned scripts](#canned-scripts) the kit needs. |

### Canned scripts

Scripts call the program's own tools by name, so each folder brings these. Name them `<name>-<script>.json`. Every harness's scripts share one namespace. The kit reads both folders. The platform's canned model has only `scripts/`.

| Script | Replies |
| --- | --- |
| `plant` | Two successful calls to `files` tools that leave `planted.txt` holding `planted in the workspace` and a line break, then any text. |
| `crash` | A command that kills the program, such as `kill -KILL $PPID`. |
| `wait` | A command that outlasts the test, such as `sleep 3600`. |
| `profile` | When the system prompt contains `Report the quantity.`, open the skill `total`, then answer `Profile applied.` List the terminal and code tools in `forbidden_tools`. |
| `save-reference` | Only with memory: save `Reference is blue.` to `MEMORY.md`, then any text. |

[Example scripts](../../eval/harnesses/hermes/scripts) · [Example profile](../../eval/harnesses/hermes/tests/scripts/hermes-profile.json) · [Script format](../../apps/canned-model/README.md#scripts) · [Second adapter test](../../eval/adapter_kit/tests/test_second_adapter.py)

### Verify and install

Start Docker. Replace `local-hermes` with the adapter folder name. Never copy kit results from another release.

```sh
uv run --directory eval pytest adapter_kit --verbose --harness local-hermes \
  --ignore=adapter_kit/tests/test_second_adapter.py
```

1. Include `kit-results.json` with the adapter. Each release needs `passed == total > 0` and an empty `failures` list.
2. Run `docker compose up --build -d` and check **Harness adapters → Installed versions**.
3. Choose the build in **Harness Configs**. **Install version** restores a previously removed release.

[Kit cases](../../eval/adapter_kit/tests/test_adapters.py) · [Image build](../../eval/runner/images.hcl) · [Registration](../../apps/api/src/setup/harness-folder.ts) · [Eligibility check](../../apps/api/src/adapters/builds.ts)

## Add a model

A platform **model entry** describes a provider model. A project **model config** pins an entry version and generation settings.

> [!IMPORTANT]
> [Sync retires entries missing from the catalogue](../../apps/api/src/models/discovery.ts). To add one entry manually, use **Models → Add model**, enter the exact proxy name and reason, then **Create draft**.

1. **Discover.** In **Models → Proxy link**, choose **Test link**. Close the dialog and choose **Sync models**.
2. **Register.** In the [canned catalogue](../../apps/canned-model/src/models.controller.ts), select **Register** for `acme-large-2`. Keep its 8,192-token context window and set **Max output tokens** to 1,024. For a known family such as `mistral-large-4`, choose **Review**.
3. **Approve.** Check **Capability JSON** against its sources. Leave unverifiable settings unknown. Enter a reason, **Save version**, then **Approve**.
4. **Pin.** In **Model Configs → New model config**, choose the entry, version and settings. Add a name and change note, then **Save version**. Check harness compatibility in the experiment matrix preview.

<details>
<summary><strong>Prices and provider tests</strong></summary>

- Enter verified input, cached input and output rates in USD per million tokens with a price date. Leave missing prices blank.
- A cached input price requires an ordinary input price. Cached tokens are a subset of input.
- A separate capability test can incur charges on a live provider.

</details>

### Model adapter interface

An existing proxy model usually needs only registry configuration. A different API needs a translator in the gateway or proxy.

| Boundary | Contract |
| --- | --- |
| [Discovery](../../apps/gateway/src/discovery.controller.ts) | For a proxy base ending in `/v1`, `GET /v1/models` returns a `data` array of entries with `id`. Optional `GET /model/info` supplies the real name, limits, tool support and prices per token. |
| [Harness request](../../apps/gateway/src/chat.controller.ts) | Send `POST /v1/chat/completions` with the attempt bearer token, a non-empty `messages` array and optional `stream`. The [gateway applies the issued settings](../../apps/gateway/src/issued-settings.ts) and controls routing. |
| [Provider request](../../apps/gateway/src/proxy-link.ts) | The proxy receives Chat Completions. The direct Luna route [translates requests and replies](../../apps/gateway/src/responses.ts) for the Responses API. The gateway attaches provider credentials outside the trial container. |
| [Provider reply](../../apps/gateway/src/reply.ts) | Support JSON or server-sent events, finish reasons and failures. Report `usage.prompt_tokens`, `usage.completion_tokens` and, when available, `usage.prompt_tokens_details.cached_tokens`. Cached tokens are a subset of input. |

<details>
<summary><strong>Extend the gateway</strong> · Family defaults, routing and tests</summary>

- **New family.** Add an entry to [model-families.json](../reference/capability-map/model-families.json) following the [capability schema](../reference/capability-map/capability.schema.json). [Setup](../../apps/api/src/capabilities/entries.ts) imports new entries and preserves existing versions.
- **New provider API.** Extend [routing](../../apps/gateway/src/settings.ts) and the request and reply paths above. Preserve the [call result](../../apps/gateway/src/attempts.ts) with its ending, real model, token counts and reported cost.
- **Tests.** Exercise whole replies, streaming, cancellation, errors and usage with local fixtures.

```sh
pnpm --filter @goblet/gateway test
```

[Registration tests](../../e2e/tests/models.spec.ts) · [Settings and pricing tests](../../apps/api/test/models.test.ts) · [Gateway tests](../../apps/gateway/test) · [Cached usage tests](../../apps/gateway/test/cache-usage.test.ts)

</details>

---

[Back to the README](../../README.md) · [Design](../design/design-document.md) · [Grading and statistics](./methods.md) · [Known limits](../known-limits.md)
