# OpenCode

The [adapter](adapter.py) starts a CLI process per session. A fixed title avoids spending a model call on naming. The gateway enforces call limits. See [headless integration](../../../docs/research/opencode-headless.md).

## Trace

The CLI reports completed tools. During pauses, the adapter reads running parts from the trial's session database so cancellation can precede completion. The trace includes supplied instructions but omits the generated system prompt.

## Canned model

[Folder tests](tests/test_opencode.py) cover active tools, skill loading, command failures and token-file cleanup. On upgrade, change [manifest](manifest.json) and [capabilities](capabilities.json) together. Run from the repository root with Docker and check [kit results](kit-results.json).

```sh
uv run --directory python --frozen pytest --harness opencode adapter_kit/tests/test_adapters.py harnesses/opencode
```
