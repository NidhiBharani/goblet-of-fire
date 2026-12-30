[Wiki](../README.md) / [Adapters](extend.md#add-a-harness) / **Process contract**

# Harness process · v1

**Any executable that reads JSON and writes JSON Lines can drive a trial.** Adding one takes no Python: no `adapter.py`, package or language binding. Each invocation is a new process. Keep continuation state in the supplied home.

```mermaid
sequenceDiagram
    participant R as Runner
    participant H as Executable
    participant G as Gateway
    R->>H: describe · no trial data
    H-->>R: installed version · exit 0
    R->>H: run · TrialSpec + home + workspace
    opt Model call
        H->>G: messages + scoped token
        G-->>H: response or limit
    end
    H-->>R: zero or more events
    H-->>R: one terminal result · exit 0
```

## Folder

Copy the [Node.js example](../examples/stdio) to `eval/harnesses/<name>/`. Change its name in the manifest, the capabilities and the Dockerfile paths. `manifest.json` names the executable:

```json
{
  "name": "stdio",
  "version": "1.0.0",
  "image": "goblet-runner-stdio",
  "command": ["/app/harnesses/stdio/process/echo"]
}
```

- **Command** · An absolute executable followed by argument strings. The runner invokes it directly, without a shell.
- **Source** · Put it in `process/`, in any language, with its own tests. Build it and run those tests in an earlier Dockerfile stage that the final stage copies from. Nothing else runs them. The final stage starts `FROM runner`.
- **Version** · The build gets each release as the argument `HARNESS_VERSION`. Fail the build if the source holds another version.
- **Capabilities** · [`capabilities.json`](../examples/stdio/capabilities.json) alone declares all seven settings. Copy it into the image beside `manifest.json`.

## Wire format

Read one UTF-8 JSON line from stdin through EOF. Write one object per line to stdout, including a final newline. Limit each line to 20 MiB.

| Operation | Input | Required response |
| --- | --- | --- |
| `describe` | `{"protocol":1,"op":"describe"}` | `{"type":"description","version":"1.0.0"}` within 10 seconds. Read the version from the installed program. The manifest must list it. |
| `run` | `protocol: 1`, `op: "run"`, [`spec`](../../packages/contracts/examples/TrialSpec.json), `home`, `workspace` | Any events, then exactly one `result`. The working directory is the workspace. |

```json
{"type":"result","ending":"finished","answer":"OK","usage":{"steps":1,"input_tokens":12,"output_tokens":1}}
```

- **Events** · `message`, `tool_call`, `tool_result`, `memory_loaded`, `memory_written`, `skill_offered` and `skill_used`. The [JSON Schema](../../packages/contracts/schema/contracts.schema.json) defines them and there is [an example of each](../../packages/contracts/examples/TraceEvent). The runner writes all others.
- **Endings** · `finished`, `steps`, `tokens`, `harness` or `provider`. The last two require a nonempty `message`. The answer of a finished session is the text of its last assistant `message` event. It may be null for any other ending.
- **Usage** · `steps` counts the model calls that were answered. The token counts are the sums of `prompt_tokens` and `completion_tokens`.
- **Tool calls** · Give every `tool_call` a `tool_result` with the same `call_id` and `tool`, even for a tool that does not exist. Report that one as `other` and failed, tell the model and go on.
- **Environment** · Only `PATH`, `LANG`, `LC_ALL`, `HOME`, `TMPDIR` and the proxy variables. Set others in the command: `["/usr/bin/env", "JAVA_HOME=/opt/java", "/app/harnesses/<name>/process/run"]`.
- **Stop** · Handle SIGTERM promptly. The runner escalates after three seconds and cleans up descendants. The orchestrator enforces trial deadlines.
- **Faults** · A nonzero exit or malformed stream fails the trial. The error names the exit status or the line. Replace lone surrogates such as `\ud83d`, which a text cut by length can leave: they are not UTF-8. The runner discards stderr because it could hold the token.

## What the executable applies

| From `spec` | Do |
| --- | --- |
| `gateway_address`, `trial_token` | Send Chat Completions requests there with the token as the key. Never echo it. The gateway records charges and applies the model settings and budgets. |
| `question`, `instructions` | Send both. Report the system prompt and the question as `message` events. |
| `chat_turn` | Start a conversation at 0 or 1. Above 1, continue the one saved in `home`. |
| `tools` | Offer only these purpose groups. Null means all. |
| `skills` | With `mode` `off`, offer none, even if `profile` lists some. Otherwise install each profile skill's files in `home`. `SKILL.md` starts with its `name` and `description`. `profile_only` leaves out the program's own skills. Report one `skill_offered`, and `skill_used` when the agent opens one. Events carry the version as text: `7` becomes `"7"`. |
| `memory` | With `on` false, ignore `files`. Otherwise install them in `home`. Report what the program loads and changes. |

The runner has already written the starting files to the workspace.

## Model calls

Post `model` from `spec.settings`, `messages` and any `tools` to `<gateway_address>/chat/completions`. Leave `tools` out when there are none. A streamed reply is optional.

- **Reply** · Visible reasoning is in `reasoning_content` beside `content`. Report it as `reasoning` in the `message` event.
- **Refusal** · A reply can have status 200 and the finish reason `content_filter` or `refusal`. End with `provider` and a message that says the model refused.
- **Waiting** · The gateway retries and waits out rate limits itself. Do not retry, and set no timeout of your own. Many HTTP clients have a default one.
- **No answer** · A gateway that cannot be reached ends the session with `provider`.

When the gateway refuses a call, its [error code](../../packages/contracts/examples/GatewayError.json) decides the ending: `step_budget_reached` is `steps`, `token_budget_reached` is `tokens` and the other three are `provider` with their message. Without one of these codes, a status from 400 to 499 other than 408 and 429 means that the request was wrong, so end with `harness`. End with `provider` for the rest.

## Test an implementation

The example echoes the question offline. It exercises the transport only. A production harness also needs its own [canned scripts](extend.md#canned-scripts) and a [passing kit](extend.md#verify-and-install).

```sh
printf '%s\n' '{"protocol":1,"op":"describe"}' | docs/examples/stdio/process/echo
jq -c '{protocol: 1, op: "run", spec: .valid["every setting given"], home: "/tmp", workspace: "/tmp"}' \
  packages/contracts/examples/TrialSpec.json | docs/examples/stdio/process/echo
uv run --directory eval pytest -q adapter_kit/tests/test_process_adapter.py
```

[Bridge](../../eval/runner/src/runner/process_adapter.py) · [Example Dockerfile](../examples/stdio/Dockerfile) · [Protocol tests](../../eval/adapter_kit/tests/test_process_adapter.py)
