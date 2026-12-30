# How Pi runs headless

[Adapter](../../python/harnesses/pi/adapter.py) · [Pinned package 1.11.0](https://www.npmjs.com/package/@earendil-works/pi-coding-agent/v/1.11.0) · [Integration tests](../../python/harnesses/pi/tests/test_pi.py)

## Mode

JSON mode accepts a prompt on stdin, emits one event per line and exits. RPC would keep a command channel open between prompts. The [runner](../../python/runner/src/runner/process.py) already owns process lifetime and cancellation.

## Flags and settings for an unattended run

| Setting | Purpose |
| --- | --- |
| `--offline --no-approve` | Skip catalog refresh and interactive workspace approval. |
| `--no-session` | Keep trial conversations in memory. Chat uses a dedicated session file instead. |
| `--tools`, `--no-tools` | Restrict available tools to the selected file and terminal capabilities. |
| `defaultProvider`, `defaultModel` | Select the exact model name. The CLI can interpret a colon as a thinking level. |

## Home folder

Pi loads `~/.pi/agent/AGENTS.md` on each session. A fresh trial home prevents earlier instructions from carrying over between trials. Pi has no native persistent memory mode.

## The gateway as a provider

The adapter writes a temporary `models.json` for the gateway's OpenAI-compatible endpoint. Pi adds `/chat/completions` to the base URL. The gateway controls retries, so the adapter disables Pi's own retry loop.

## Events

**A failed model call can exit zero.** Read the final assistant message's `stopReason` and `errorMessage`. Check `compaction_end` separately because summaries also call the model. Keep [budget errors](../../apps/gateway/src/chat-error.ts) distinct from context overflow to avoid triggering a summary.

Match tool events by `toolCallId`. Record skill use only after a successful read of an offered skill.
