# How Pi runs headless

Checked on 2026-12-26 against `@earendil-works/pi-coding-agent` 1.11.0, the version the runner image pins. Sources are the package's own files (`npm pack @earendil-works/pi-coding-agent@1.11.0`), `pi --help`, and runs of the installed program against the canned model. A path such as `docs/json.md` is a path inside that package. 1.12.0 was one day old on this date, so the release before it was chosen.

## Mode

Pi has four modes: interactive, print, JSON and RPC (`docs/cli-integration.md`).

| | JSON mode | RPC mode |
|---|---|---|
| Start | `pi --mode json`, prompt from the arguments or stdin | `pi --mode rpc`, prompts sent as commands on stdin |
| Output | One JSON object per line on stdout, then it exits | The same events, and it stays until stdin closes |
| Stop | SIGTERM | An `abort` command, or SIGTERM |

The adapter uses **JSON mode**: a trial's session is one prompt that ends by itself. RPC adds a second protocol and gives nothing this needs.

- Stdin is read to its end, trimmed, and becomes the prompt (`dist/main.js`, `readPipedStdin`; `docs/cli.md`). It avoids the length limit on one argument, and a question that starts with `-` or `@` is not read as an option or a file.
- Stdout holds only events. Diagnostics go to stderr (`docs/json.md`).
- **The exit status is 0 even when the model call failed.** "A failed or aborted assistant response appears in the event stream but does not by itself produce a nonzero exit status" (`docs/cli-integration.md`). Seen in every failing run below. The outcome has to be read from the events.

## Flags and settings for an unattended run

| What | Why | Source |
|---|---|---|
| `--mode json` | Events on stdout | `pi --help` |
| `--offline` | No version check, no model catalog refresh | `docs/cli.md`, `docs/environment-variables.md` (`PI_OFFLINE`) |
| `--no-session` | Keeps the conversation in memory only | `pi --help` |
| `--no-approve` | Ignores `.pi` in the workspace, and settles the trust question without asking | `docs/cli.md` |
| `defaultProvider`, `defaultModel` in `settings.json` | Exact names. `--model` takes a pattern and reads `:` as a thinking level | `docs/settings.md`, `docs/cli.md` |
| `retry.enabled: false` in `settings.json` | The model gateway already retries (ADR-0006). Pi would otherwise try a failed call 3 more times, after 2, 4 and 8 seconds | `docs/settings.md` |

`enableAnalytics` is off by default. Default tools are `read`, `bash`, `edit` and `write`. The `grep` and `find` tools fetch `rg` and `fd` when these are missing (`dist/core/tools`), and are off by default.

## Home folder

Pi's config folder is `~/.pi/agent`, moved with `--agent-dir` or `PI_CODING_AGENT_DIR` (`docs/configuration.md`). It holds `settings.json`, `models.json`, `auth.json` and `AGENTS.md`. **`AGENTS.md` there is loaded into every session**, so a file written to it is what one trial could leak to the next. Pi has no other built-in memory.

## The gateway as a provider

`models.json` in that folder (`docs/models.md`, `docs/models-configuration.md`):

```json
{
  "providers": {
    "gateway": {
      "baseUrl": "http://gateway:3000/v1",
      "api": "openai-completions",
      "apiKey": "the trial's token",
      "models": [{ "id": "the model name", "maxTokens": 4096 }]
    }
  }
}
```

- `baseUrl` includes `/v1`. Pi adds `/chat/completions` and streams.
- In `apiKey`, `$NAME` is an environment variable and a leading `!` runs a command. `$$` and `$!` are a literal `$` and `!`.
- `contextWindow` is 128,000 and `maxTokens` 16,384 when left out.
- A provider with a key needs no sign-in.

## Events

Defined in `docs/json.md` and `docs/message-types.md`. The first line is a `session` header. The adapter needs these:

| Event | Holds |
|---|---|
| `message_end` | A finished `message`. `role` is `system`, `user`, `assistant` or `toolResult`. `timestamp` is when Pi made it, in milliseconds. A `toolResult` comes once every tool call of the round has ended, and before the next model call |
| `tool_execution_start` | `toolCallId`, `toolName`, `args` |
| `tool_execution_end` | `toolCallId`, `toolName`, `result.content`, `isError`, `durationMs` (absent when the tool did not run) |
| `compaction_end` | `errorMessage` when a summary call failed |
| `agent_settled` | Pi has no more work. Then it exits |

- The system message has an empty `content`; its text is in `sections`, a named list of parts.
- Assistant content is a list of `text`, `thinking` and `toolCall` blocks.
- `stopReason` is `stop`, `length`, `toolUse`, `error` or `aborted`. With `error`, `errorMessage` says why.
- A call to a tool that does not exist gives a start and an end with `isError: true`.
- Events are split on `\n` only.

## How a failed model call looks

`errorMessage`, seen by running Pi against the canned model:

| Answer | `errorMessage` |
|---|---|
| An error status with an OpenAI error body | `400: {"message":"...","type":"...","param":"messages","code":"context_length_exceeded"}`: the status, then what was under `error` |
| Finish reason `content_filter` | `Provider finish_reason: content_filter` |
| The connection dropped | `Connection error.: other side closed (UND_ERR_SOCKET)` |

So the error's `code` reaches the adapter whole. Pi also reads the text: a message such as "token limit exceeded" or "too many tokens" counts as a passed context limit and starts a summary call (`@earendil-works/pi-ai`, `dist/utils/overflow.js`). A budget error must not use those words.

## What it connects to

One session in the runner image was traced with `strace -e trace=connect` on a network that could reach the internet, with the flags above. Pi and everything it started made two connections: Docker's own name server, and the gateway's address and port. The gateway received the token and the model name exactly as written, with `!` and `$` in the one and `:high` in the other. Questions that began with `/`, `-` and `@` arrived unchanged.

## Stopping

SIGTERM ends JSON mode with status 143, after Pi has killed the commands its `bash` tool started (`dist/modes/print-mode.js`). Each of those runs in a process group of its own (`dist/core/tools/bash.js`), so killing only Pi's group would miss them. After SIGKILL nothing cleans them up.
