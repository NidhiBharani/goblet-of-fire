# How Hermes runs headless

Checked 2026-12-27 against the tagged sources
[1.1.1](https://github.com/NousResearch/hermes-agent/tree/v1.1.1) and
[1.1.0](https://github.com/NousResearch/hermes-agent/tree/v1.1.0).
Paths below are inside those releases. The Python package metadata in 1.1.1 still says
1.0.6. Hermes reads packaged identity from install-stamp.json
(`hermes_cli/version_info.py`). Use its own `scripts/write_install_stamp.py` with
the verified release commit and the external update mechanism for Docker.

## One query

[CLI reference](https://github.com/NousResearch/hermes-agent/blob/v1.1.1/apps/docs/content/en/reference/cli-commands.md)

`hermes chat -q "question" --format stream-json --yolo` requests a quiet one-shot
run. A bare query can seed an interactive session. Standard output carries JSON
lines with millisecond timestamps. The init record names the model and session.
Text arrives as deltas, tool_use and tool_result share a call ID when available,
and result holds text, usage, duration, errors and the exit code. A tool result
is capped at 5,000 characters. Exit 0 means complete, 1 failed or partial, 130
interrupted. A rate-limited Kanban worker can also exit 75.

## Library in a child process

[Python guide](https://github.com/NousResearch/hermes-agent/blob/v1.1.1/apps/docs/content/en/guides/python-library.md)
and [AIAgent](https://github.com/NousResearch/hermes-agent/blob/v1.1.1/run_agent.py)

The library gives access to the system message, reasoning, original provider
errors and tool results before CLI display limits. Start one AIAgent per session
and call run_conversation. Pass provider custom, api_mode chat_completions,
model, base_url (the gateway address including /v1) and api_key (the trial
token) explicitly. No login, CLI boot or CLI update check is needed.
HERMES_YOLO_MODE=1 must be set **before** imports (`approval/gate.py`).
Use quiet_mode, skip_background_review and the offline context in
`agent/model_metadata_http.py` to avoid background work and catalog probes.

- `agent/turn_api_call.py` passes the outgoing messages to the streaming call.
  Its completed response includes the finish reason, message and usage.
  The gateway owns retries, limits and cost. Observe errors before Hermes
  converts them to text or tries to recover.
- `agent/tool_executor.py` calls tool_start_callback with ID, name and arguments,
  and tool_complete_callback with the result too. The enabled_toolsets names
  in `tools/toolsets.py` include file, terminal, code_execution, skills and
  memory. Web tools and session search can be left out.
- Library calls return a result object. The CLI exit codes do not apply.
  The runner can stop the child with SIGTERM, escalate to SIGKILL and reap
  descendants, even when a terminal command is still running.

## State

[Memory](https://github.com/NousResearch/hermes-agent/blob/v1.1.1/apps/docs/content/en/user-guide/features/memory.md)
and [skills](https://github.com/NousResearch/hermes-agent/blob/v1.1.1/apps/docs/content/en/user-guide/features/skills.md)

HERMES_HOME moves the default ~/.hermes directory. In memories/, MEMORY.md has
2,200 characters and USER.md has 1,375 (`hermes_cli/config_defaults.py`).
Seed the former. Entries are separated by a section sign on its own line.
The prompt gets a frozen snapshot at session start. The memory tool changes
the files as it runs, so take the before and after at each tool completion.
The two flags are memory_enabled and user_profile_enabled.

`tools/skills_sync.py` seeds skills/ from the bundled SKILL.md folders.
The index depends on the available tools and platform. Read the visible names
from the available_skills block (`agent/prompt_builder.py`), including condensed
categories. A successful skill_view opens a skill.
