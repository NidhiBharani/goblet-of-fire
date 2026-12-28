# OpenCode

One OpenCode CLI process runs a session. The [headless research note](../../../docs/research/opencode-headless.md)
links to the pinned release's manual and source. The image reads its version from
`manifest.json` unless the build supplies `HARNESS_VERSION`. Update the manifest and
`capabilities.json` together and run the kit from the repository root.

```sh
uv run --directory python pytest --harness opencode adapter_kit/tests/test_adapters.py harnesses/opencode
```

## Trace

The adapter reads the question from the trial spec and the assistant's text, visible
reasoning, tool results and usage from OpenCode's JSON stream. The CLI omits the
generated system prompt. The adapter records the local instructions it supplies from
`AGENTS.md`. Project config and plugins cannot supply providers. Only the model gateway
receives model calls and enforces the trial budgets.

A running tool has no CLI event until it ends. During a pause in the stream, the
adapter reads running tools from OpenCode's own session database in the trial home.
This preserves a call when the harness dies and lets a person stop a trial during a
command. Check the part format and the CLI output together on an upgrade.

`opencode debug skill` lists the skills, including the built-in one. The `skill` tool
reports the name it actually loaded. Native skills have no version in this release.
OpenCode starts a fresh conversation and reports no memory events.

## Canned model

| Marker | What the real harness does |
| --- | --- |
| `[canned-model: opencode-plant]` | Reads and overwrites `planted.txt` |
| `[canned-model: opencode-wait]` | Waits five seconds before creating `done`, unless stopped |
| `[canned-model: opencode-crash]` | Ends its own process from the terminal |

Run the crash script only in a trial container. The scripts in `tests/scripts` exercise
skill loading, model selection, a nonzero command and the lifetime of the key file.
All model replies in these tests are canned.
