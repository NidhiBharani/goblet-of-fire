# How OpenCode runs headless

[Adapter](../../python/harnesses/opencode/adapter.py) · [Pinned release 1.19.6](https://github.com/anomalyco/opencode/tree/v1.19.6/packages) · [CLI](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/web/src/content/docs/cli.mdx)

## One session

`opencode run --format json --thinking --title Trial` reads the prompt from stdin. The fixed title prevents an extra model call. Later chat turns add `--continue`.

| Evidence | Interpretation |
| --- | --- |
| `reasoning`, `text` | Completed reply parts. The generated system prompt is absent. |
| `tool_use` | Completed tool. Check `state.metadata.exit` for shell failure. A rejected call can appear as `invalid`. |
| [Session database](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/core/src/session/sql.ts) | The [processor](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/session/processor.ts) records running parts before CLI completion. This lets the runner stop a pending command. |
| `step_finish`, `error` | Read usage and finish reason, then reconcile with gateway records. Exit status alone cannot identify provider faults. |

## Files and network

The adapter sets [inline configuration](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/web/src/content/docs/config.mdx) with one gateway provider, explicit instructions and tool permissions. Project config, automatic downloads and default plugins are disabled. The [image](../../python/harnesses/opencode/Dockerfile) includes ripgrep.

## Agent settings

The gateway enforces step limits because the native final-summary prompt can still expose tools. Capture [skill discovery](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/cli/cmd/debug/skill.ts) in a file to avoid truncated pipe output. A successful `skill` event identifies the loaded name. Native skills have no version field.

## Checks against the canned model

[Regression tests](../../python/harnesses/opencode/tests/test_opencode.py) exercise cancellation before a delayed write, nonzero command exits and workspace instructions with project config disabled.
