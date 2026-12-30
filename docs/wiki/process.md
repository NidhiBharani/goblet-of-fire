[Wiki](../README.md) / [Adapters](extend.md#add-a-harness) / **Process contract**

# Harness process · v1

**Any executable that reads JSON and writes JSON Lines can drive a trial.** No Python package or language binding required. Each invocation is a new process. Keep continuation state in the supplied home.

```mermaid
sequenceDiagram
    participant R as Runner
    participant H as Executable
    participant G as Gateway
    R->>H: describe · no trial data
    H-->>R: version + capabilities · exit 0
    R->>H: run · TrialSpec + home + workspace
    opt Model call
        H->>G: messages + scoped token
        G-->>H: response or limit
    end
    H-->>R: zero or more events
    H-->>R: one terminal result · exit 0
```

## Manifest

```json
{
  "name": "stdio",
  "version": "1.0.0",
  "image": "goblet-runner-stdio",
  "command": ["/app/harnesses/stdio/process/echo"]
}
```

Use an absolute executable followed by argument strings. The runner invokes it directly. Without `command`, the [loader](../../python/runner/src/runner/harnesses.py) uses the existing Python adapter.

## Wire format

Read one UTF-8 JSON line from stdin through EOF. Write one object per line to stdout, including a final newline. Limit each line to 20 MiB. Keep diagnostics off stdout.

| Operation | Input | Required response |
| --- | --- | --- |
| `describe` | `{"protocol":1,"op":"describe"}` | One `description` within 10 seconds. Return the installed `version` and [all seven capabilities](../examples/stdio/process/echo). |
| `run` | `protocol: 1`, `op: "run"`, [`spec`](../../packages/contracts/examples/TrialSpec.json), `home`, `workspace` | Optional [session events](../../python/runner/src/runner/adapter.py), then exactly one `result`. The working directory is the workspace. |

```json
{"type":"result","ending":"finished","answer":"OK","usage":{"steps":1,"input_tokens":12,"output_tokens":1}}
```

- **Endings** · `finished`, `steps`, `tokens`, `harness` or `provider`. The last two require a nonempty `message`. The answer may be null. A nonzero process exit or malformed stream fails the adapter.
- **Trust** · Use `spec.gateway_address` with `spec.trial_token`. Never echo credentials. The gateway records charges. The runner adds session boundaries and workspace diffs.
- **Stop** · Handle SIGTERM promptly. The runner escalates after three seconds and cleans up descendants. The orchestrator enforces trial deadlines.

## Test an implementation

The [Node.js probe](../examples/stdio) echoes input offline. It exercises the transport only. A production adapter also needs its own [capabilities, scripts and passing kit](extend.md#verify-and-install).

```sh
printf '%s\n' '{"protocol":1,"op":"describe"}' | docs/examples/stdio/process/echo
uv run --directory python pytest -q adapter_kit/tests/test_process_adapter.py
```

[Bridge](../../python/runner/src/runner/process_adapter.py) · [Example Dockerfile](../examples/stdio/Dockerfile) · [Protocol tests](../../python/adapter_kit/tests/test_process_adapter.py)
