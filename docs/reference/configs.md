[Wiki](../README.md) / [Extensions](../wiki/extend.md) / **Project API**

# Project config API

Use a signed-in session under `/api/projects/{projectId}`. Deployment keys work on the [external chat endpoint](../wiki/operations.md#call-an-api-deployment).

[Library](#library) · [Experiments](#experiments) · [Playground and deployments](#playground-and-deployments) · [Item management](#item-management)

## Library

Pair a model config version with a harness config version from **one project**. Use `configId` for the library item and `versionId` to pin a revision.

| Request | Result |
| --- | --- |
| `GET /model-configs` or `GET /harness-configs` | Latest non-archived entries, including disabled ones. Append `/{configId}` for history. |
| `GET /model-config-versions` or `GET /harness-config-versions` | All selectable versions. Append `/{versionId}` for an exact version. |
| `GET /skill-versions` or `GET /seed-memory-versions` | Reusable harness resources. |
| `POST /resolve-config` | Effective settings, compatibility and warnings for a pair with optional flat `overrides`. Creates no version. |

**Preview a pair** with `POST /resolve-config`. Replace the placeholders with version IDs from the two lists.

```json
{
  "modelConfigVersionId": "<model version ID>",
  "harnessConfigVersionId": "<harness version ID>",
  "overrides": { "stepBudget": 20 }
}
```

<details>
<summary><strong>Create or revise a config</strong> · Permissions, fields and conflicts</summary>

Reading and resolving require `config.view`. Creating reusable versions requires `config.edit`, separate from run access. Editors can read the token ceiling at `GET /api/experiment-limits/token-budget`.

| Operation | Body |
| --- | --- |
| `POST /model-configs` | `name`, `reason`, `modelEntryVersionId` and optional `settings` |
| `POST /harness-configs` | `name`, `reason`, `harnessBuildId` and optional `settings` |
| `POST /{library}/{configId}/versions` | Replace `name` with the latest `baseVersionId`. Supply the pin, complete settings and reason. Use `model-configs` or `harness-configs` for `{library}`. |

- **Stale edit.** HTTP 409 means the base has changed. Reload. If the edit intentionally starts from an older version of this config, also send its ID as `basedOnVersionId`.
- **Legacy creation.** Fresh projects return HTTP 410 for otherwise valid `POST /configs` and `POST /profiles`.

[Version schemas](../../apps/api/src/configs/config.schema.ts) · [Component routes](../../apps/api/src/configs/components.controller.ts)

</details>

<details>
<summary><strong>Model settings</strong> · Output limits and reasoning effort</summary>

| Setting | Effect |
| --- | --- |
| Omitted `settings.maxOutputTokens` on creation | Request 65,536 per call within the supported range. Missing, unsupported or conditional limits stay unset. |
| Explicit number or `null` | Preserve the number or delegate to the provider. Edits start from saved values. |
| Unset `thinkingEffort` | Delegate to the model. |

For a binary [vLLM thinking switch](https://docs.vllm.ai/en/stable/features/reasoning_outputs/#automatic-enable_thinking-activation), declare `thinking_effort` with `support: "yes"`, `param: "reasoning_effort"` and `values: ["none", "high"]`. Goblet displays **No thinking** and **Thinking**. The proxy must forward those values. Keep distinct effort levels for models that support them.

</details>

## Experiments

For a draft, append the paths below to `/experiments/{experimentId}`. Matrix edits require the owner or an admin with `experiment.run`, `experiment.view` and `config.view`.

**Compare three step budgets.** Save the task selection, repetitions and prices, then send this body to `POST /matrix/preview`.

```json
{
  "modelConfigVersionIds": ["<model version ID>"],
  "harnessConfigVersionIds": ["<harness version ID>"],
  "settings": { "stepBudget": [10, 20, 30] },
  "compareBy": ["stepBudget"]
}
```

Three supported, distinct budgets yield **three runs and three comparisons**. Two compare against the baseline. The third compares the other budgets directly, reusing the trials.

| Step | Route | What to check |
| --- | --- | --- |
| Preview | `POST /matrix/preview` | Inspect `matrix.cells` for `resolved` settings, incompatibility `reason` or `equivalentTo` shared run. Check `runs`, `trials` and `plannedComparisons`. |
| Apply | `POST /matrix` | Repeat the choices with preview cell keys for `selected` and `baseline`. Omit both to use all compatible cells and the first compatible baseline. |
| Lock | `POST /start` | Re-read the draft before any PUT. Preserve `baselineId` and `compared[].configVersionId`. Start only when ready to run. |
| Inspect | `GET /config-versions` | An applied cell's `configVersionId` matches its local snapshot's `versionId`. |
| Reuse | `POST /results/save-configs` | Editors can save a scored snapshot with `configVersionId`, `reason` and `modelName`, `harnessName` or both. Use the returned component IDs for deployment. |

<details>
<summary><strong>Matrix rules, prices and blocked attempts</strong></summary>

- Each setting is an array of alternatives. Omitted settings retain saved values. All config, skill and seed versions must belong to the project, even in unselected cells.
- Use `compareBy` dimensions or explicit `pairs` with `reference` and `compared` keys. Preview again after edits. A PUT that omits the matrix and comparisons retains them.
- Goblet tags automatic `plan.prices` with `catalog: true`. Omit that tag on any manual rate, including a revised suggestion.
- If a dependency becomes unavailable, running attempts may finish. New ones pause with `pause.reason` set to `config unavailable`. Follow `pause.detail`, restore eligibility and resume. HTTP 409 means the block remains.
- To change a locked version, start a new experiment. Check `GET /repeat-preview` for proxy alias changes first.

[Matrix schema](../../apps/api/src/experiments/matrix.schema.ts) · [Model and harness setup](../wiki/extend.md)

</details>

## Playground and deployments

| Goal | Request |
| --- | --- |
| Try a pair | `POST /chat-options` previews a pair with optional overrides. `POST /chats` starts a Playground conversation with that selection or Chat with a `deploymentId`. Send `replayOf` to replay. |
| Check evidence | `POST /deployments/preview` accepts a pair without overrides. `evaluated` checks for scored trials with those exact effective settings in this project. |
| Publish | `POST /deployments` with the pair, `name`, `channel` (`chat` or `api`), `enabled` and `confirmed: true`. Requires `config.live`. Managing keys requires `api.manage`. |
| Switch or restore | `PUT /deployments/{deploymentId}` with the pair or a historical `restoreChangeId`. Include `confirmed: true` in both cases. |

## Item management

<details>
<summary><strong>Copy and archive library versions</strong></summary>

Library kinds are `model-configs`, `harness-configs`, `skills` and `seed-memories`.

| Route | Purpose |
| --- | --- |
| `GET /library/{kind}/{versionId}/usage` | Inspect dependencies. |
| `POST /{kind}/{id}/copy` | Supply destination `projectId`, source `versionId` and an optional new config `name`. Cross-project harness copies include independent resources. Editing needs destination permissions. |
| `POST /{kind}/{id}/archive` or `/restore` | Requires `item.archive`. Check deployment dependencies on HTTP 409. |
| `GET /library/{kind}/archived` | List archived entries. |

</details>

<details>
<summary><strong>Rename, disable or remove project items</strong></summary>

Use `GET /items?show=active`, `disabled`, `archived` or `unused` within the account's `item.archive` scope. Append the suffixes below to `/items/{kind}/{id}`, using item IDs.

Kinds include `model_config`, `harness_config`, `skill`, `seed_memory`, `task`, `task_set`, `saved_setup`, `deployment` and `experiment`. The built-in Project tasks set stays available.

| Operation | Conditions |
| --- | --- |
| `PUT /name` with `{"name":"Returns"}` | Configs, seed memory, tasks, task sets, saved setups and deployments require the relevant edit, run or publication permission. Only owners or admins rename saved setups. |
| `PUT /availability` with `{"disabled":true}` or `{"disabled":false}` | Library items, tasks, sets and saved setups require `item.archive`. Deployments and experiments have separate controls. |
| `POST /archive` or `POST /restore` | Requires `item.archive`. Disable deployments and finish or cancel experiments before archiving. |
| `DELETE` on the item | Requires `item.delete`. HTTP 204 means success. HTTP 409 may list `dependents`. Archived references still count. |

`DELETE /api/projects/{projectId}` removes an empty project and its initial starter library.

</details>
