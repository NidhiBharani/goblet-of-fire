# Project config API

These routes use a signed-in project session under `/api/projects/{projectId}`. Deployment keys are for the [external chat endpoint](../../README.md#call-an-api-deployment). A saved pair consists of `modelConfigVersionId` and `harnessConfigVersionId` from the same project. Use each component’s `versionId`, separate from its library identity `configId`. Fresh projects reject standalone creation at `POST /configs` and `POST /profiles` with HTTP 410 for an otherwise valid, authorized request.

## Library

When creating a model config, omitting `settings.maxOutputTokens` requests 65,536 tokens per call, bounded by the selected entry and its supported range. A missing, unsupported or conditional limit stays unset. Explicit numbers and `null` (provider default) are preserved. Editing a saved config starts with its exact settings.

Thinking is configured per model entry. An unset `thinkingEffort` delegates to the model. For a binary vLLM entry, declare `thinking_effort` with `support: "yes"`, `param: "reasoning_effort"` and `values: ["none", "high"]`. Goblet shows **No thinking** and **Thinking** and records the actual requested value. See [vLLM automatic thinking activation](https://docs.vllm.ai/en/stable/features/reasoning_outputs/#automatic-enable_thinking-activation). The proxy must forward these values. Keep distinct effort levels for models that support them.

- `GET /model-configs` and `GET /harness-configs` return the latest non-archived versions, including disabled items. Use `GET /model-config-versions` and `GET /harness-config-versions` for all selectable versions. Append a version ID to read an exact pin. The corresponding `/model-configs/{configId}` and `/harness-configs/{configId}` include history.
- To create an entry, POST to its library with `name`, `reason`, optional `settings` and either `modelEntryVersionId` or `harnessBuildId`. To revise an entry, POST to its `/{configId}/versions` with `baseVersionId` in place of `name`, the pin, complete settings and a reason. Use the latest version for `baseVersionId`. A mismatch returns HTTP 409. If the edit started from an older version, supply that version as `basedOnVersionId`. It must belong to the same config and defaults to `baseVersionId`. See [settings and version schemas](../../apps/api/src/configs/config.schema.ts).
- Use `GET /skill-versions` and `GET /seed-memory-versions` for reusable harness resources. `POST /resolve-config` takes a saved pair and optional flat `overrides`. It checks support and returns the effective settings and warnings without creating a version.
- Viewing and resolving require `config.view`. Writing a reusable config requires `config.edit`. Editors can read the current token ceiling at `GET /api/experiment-limits/token-budget` without run access. Running experiments does not grant edit access.

For `model-configs`, `harness-configs`, `skills` and `seed-memories`, inspect `GET /library/{kind}/{versionId}/usage`. Duplicate a version with `POST /{kind}/{id}/copy`, supplying the destination `projectId`, source `versionId` and an optional new `name` for configs. A harness copy across projects includes independent copies of pinned resources. Editing those resources requires permission in the destination.

Use `POST /{kind}/{id}/archive` or `POST /{kind}/{id}/restore` with `item.archive`. Archive checks include deployment dependencies. A conflict returns 409. `GET /library/{kind}/archived` lists archived entries.

## Item management

Use `GET /items?show=active`, `disabled`, `archived` or `unused` to list items within the caller’s `item.archive` scope. The item address is `/items/{kind}/{id}`. Use the library identity, not a version ID. Kinds include `model_config`, `harness_config`, `skill`, `seed_memory`, `task`, `task_set`, `saved_setup`, `deployment` and `experiment`. The built-in Project tasks set stays available.

- PUT to the item’s `/name` with `{"name":"Returns"}` to rename a config, seed memory, task, task set, saved setup or deployment. This requires the corresponding edit, run or publication permission. Only the owner or an admin can rename a saved setup.
- PUT to `/availability` with `{"disabled":true}` or `{"disabled":false}` for library items, tasks, task sets and saved setups. This uses `item.archive`. Deployments retain their separate enable and disable operation. Running experiments use pause, resume and cancel.
- POST to `/archive` or `/restore` with `item.archive`. Archive a deployment only after disabling it. Finish or cancel running experiments first.
- DELETE the item address with `item.delete`. Success returns 204. A dependency conflict returns 409 and can include `dependents` with names and permitted links. Archived references still count. DELETE on `/api/projects/{projectId}` removes an empty project and its initial starter library.

## Experiments

For an existing draft, the following paths are relative to `/experiments/{experimentId}`. The owner or an admin needs `experiment.run`, `experiment.view` and `config.view` to change the matrix.

1. Save the task selection, repetitions and prices for a current estimate. POST to `/matrix/preview` with arrays of saved version IDs. Each field under `settings` is a list of alternatives. Omitted settings keep their saved values.
2. Inspect `matrix.cells`. A cell carries its source selection, effective values in `resolved`, a reason for incompatibility or an `equivalentTo` key for a shared run. The response counts `runs`, `trials` and `plannedComparisons` separately.
3. POST the same choices to `/matrix` to replace the draft selection. Supply `selected` and `baseline` as cell keys from that preview. Omit them to use all compatible cells and the first compatible selection as baseline. Add `compareBy` dimensions or explicit `pairs` of `reference` and `compared` keys. Preview again if choices change. See the [matrix schema](../../apps/api/src/experiments/matrix.schema.ts).
4. Read the updated experiment before saving any other plan fields. Keep its `baselineId` and `compared[].configVersionId` values. The server retains the matrix and comparisons if omitted on PUT. Use `POST /start` to lock a ready plan.
5. `GET /config-versions` reads the experiment’s exact snapshots. Each snapshot’s `versionId` matches the selected cell’s `configVersionId` after applying the matrix. This ID is local to the experiment. To reuse a setup with scored evidence, an editor can POST to `/results/save-configs` with the cell’s `configVersionId`, `reason` and either or both of `modelName` and `harnessName`. Use the saved component IDs for Chat or deployment.

Every config, skill and seed memory version in a saved matrix must belong to this project, including versions in omitted cells. In `plan.prices`, the server marks automatically supplied rates with `catalog: true`. Clients setting manual rates must omit this marker, including when editing a suggested rate.

If a dependency becomes unavailable after lock, new attempts pause with `pause.reason` set to `config unavailable` and a remedy in `pause.detail`. Running attempts can finish. Restore eligibility and resume, or choose another version in a new experiment. A blocked resume returns HTTP 409. Check `GET /repeat-preview` for warnings about changes behind a proxy name even if the pinned catalog version still exists.

For example, substitute actual project version IDs before previewing this step budget comparison.

```json
{
  "modelConfigVersionIds": ["<model version ID>"],
  "harnessConfigVersionIds": ["<harness version ID>"],
  "settings": { "stepBudget": [10, 20, 30] },
  "compareBy": ["stepBudget"]
}
```

With all three budgets supported and distinct, this makes three runs. In addition to the two comparisons against the baseline, the remaining two budgets are compared directly. All comparisons use the same trial results.

## Playground and deployments

- `POST /chat-options` previews a saved pair with optional overrides. `POST /chats` accepts that selection for a private Playground conversation, or `deploymentId` for Chat. Include `replayOf` to replay a conversation.
- `POST /deployments/preview` accepts a saved pair without overrides. Its `evaluated` flag checks the exact effective settings against scored experiment trials in the project.
- Create a deployment with `POST /deployments`, supplying the pair, `name`, `channel` (`chat` or `api`), `enabled` and `confirmed: true`. To switch, PUT the pair and confirmation to `/deployments/{deploymentId}`. To restore, send `restoreChangeId` from its change history and confirmation instead. Publishing requires `config.live`. Key management requires `api.manage`.
