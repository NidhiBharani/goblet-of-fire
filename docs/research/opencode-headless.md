# How OpenCode runs headless

Checked 2026-12-27 against [v1.19.6](https://github.com/anomalyco/opencode/tree/v1.19.6/packages).
The links below point to the manual and source shipped at that tag. Source paths start in
[opencode/src](https://github.com/anomalyco/opencode/tree/v1.19.6/packages/opencode/src)
or [core/src](https://github.com/anomalyco/opencode/tree/v1.19.6/packages/core/src).

## One session

[CLI](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/web/src/content/docs/cli.mdx)
and [run.ts](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/cli/cmd/run.ts)

`opencode run --format json --thinking --title Trial` reads a question from stdin.
Without positional arguments it keeps the piped text. A fixed title matters. Otherwise
`session/prompt.ts` can ask the model for a title and spend a step. Local mode handles
the SDK calls in process. It needs no listening server.

Each stdout line is a JSON event with a timestamp in milliseconds and a session ID.

| Event | What to read |
| --- | --- |
| step_start | Start of a reply |
| reasoning, text | Completed parts, with the text in `part.text`. Reasoning needs `--thinking` |
| tool_use | `part.callID`, tool name, state with input, output or error, start and end times |
| step_finish | Finish reason and token counts, including cache usage |
| error | The session error, with provider details under `error.data` |

The CLI emits no start for a running tool. OpenCode records its parts in the session
database as it goes ([processor](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/session/processor.ts),
[part table](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/core/src/session/sql.ts)).
The `invalid` tool represents a rejected tool call. Its input names the tool the model
asked for (`session/llm.ts`, `tool/invalid.ts`).

Normal completion exits 0. The CLI sets exit code 1 for a session error. An exit code
alone cannot distinguish a refused request from a harness crash. The CLI may retry a
provider failure before emitting the error (`session/retry.ts`). Stop the process with
SIGTERM. The runner also kills and reaps any descendants that outlive it.

## Files and network

- [Paths](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/core/src/global.ts)
  are under the XDG directories for config, data, cache and state, each in an
  `opencode` subfolder. By default these are under `~/.config`, `~/.local/share`,
  `~/.cache` and `~/.local/state`. The session database normally lives under data.
  `OPENCODE_DB` can give an absolute path.
- [Configuration](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/web/src/content/docs/config.mdx)
  accepts `OPENCODE_CONFIG_CONTENT`. Disable project config so starting files cannot add
  providers, plugins or remote instructions. Keep the global config directory read-only.
  OpenCode tries to install a plugin package in each writable config directory
  (`config/config.ts`, [npm.ts](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/core/src/npm.ts)).
- [Custom providers](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/web/src/content/docs/providers.mdx)
  use `provider.gateway.npm` set to the bundled `@ai-sdk/openai-compatible`,
  `options.baseURL` set to the gateway address including `/v1`, and `options.apiKey`
  set from the trial token. Declare the model under `models`, select it with
  `model` and restrict `enabled_providers` to `gateway`. The SDK adds
  `/chat/completions` and streams (`provider/provider.ts`).
- Set `OPENCODE_DISABLE_AUTOUPDATE`, `OPENCODE_DISABLE_MODELS_FETCH`,
  `OPENCODE_DISABLE_DEFAULT_PLUGINS` and `OPENCODE_DISABLE_LSP_DOWNLOAD`.
  Supply ripgrep in the image. Without it even loading a skill can trigger a
  [download](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/core/src/ripgrep/binary.ts).
  See `cli/upgrade.ts`, `effect/runtime-flags.ts` and `core/src/models-dev.ts`.

## Agent settings

- [Permissions](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/web/src/content/docs/permissions.mdx)
  accept allow, deny and ask. Set explicit rules for unattended use. The CLI rejects
  outstanding requests unless given `--auto`. The `edit` permission also governs writes
  and patches. Web tools can be denied independently.
- [Agent steps](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/web/src/content/docs/agents.mdx)
  default to unlimited. At `agent.build.steps`, the prompt loop appends an assistant
  message asking for a summary without tools. It still passes tools to the model
  (`session/prompt.ts`). The gateway enforces the actual trial budget.
- [Skills](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/web/src/content/docs/skills.mdx)
  are folders with a `SKILL.md` containing a name and description in front matter.
  OpenCode discovers these in config folders and `skills.paths`. It also supplies
  `customize-opencode`. The system prompt lists available skills, and a successful
  `skill` call returns the loaded name in metadata (`skill/index.ts`, `session/system.ts`,
  `tool/skill.ts`). The native skill record has no version field.
- [Instructions](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/web/src/content/docs/rules.mdx)
  come from global and project `AGENTS.md`. With project config disabled, use an
  explicit local path in `instructions` (`session/instruction.ts`). A saved conversation
  can be resumed, but a fresh session has no built-in memory carried from the previous one.

## Checks against the canned model

The real CLI returned text and visible reasoning as separate parts of the same
reply. An unknown tool completed as `invalid` even though the requested tool
failed. A nonzero shell exit also completed, with the exit code in
`state.metadata.exit`. The two budget responses carried the gateway's error body
in `error.data.responseBody`. A filtered completion produced `ContentFilterError`.
An unreachable gateway produced `APIError` after OpenCode's own backoff.

[debug skill](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/cli/cmd/debug/skill.ts)
listed both the built-in and the supplied skill. Capture this command in a file.
In a pipe the CLI sometimes exited with only the first 16 KiB of its JSON written.
Only the loaded skill appeared in the session stream.

The kit's terminal command killed its OpenCode parent. The unfinished call was still
in the harness's own `part` table. During a separate stop test, waiting for
`tool_use` allowed a delayed file write to happen. Reading the running part while
the CLI was quiet let the runner stop the command before the write.
