# How Hermes runs headless

[Adapter](../../python/harnesses/hermes/README.md) · [Session implementation](../../python/harnesses/hermes/session.py) · [Hermes 1.1.1](https://github.com/NousResearch/hermes-agent/tree/v1.1.1) · [Hermes 1.1.0](https://github.com/NousResearch/hermes-agent/tree/v1.1.0)

## Library in a child process

The [CLI](https://github.com/NousResearch/hermes-agent/blob/v1.1.1/apps/docs/content/en/reference/cli-commands.md) truncates displayed tool results at 5,000 characters. The adapter uses [AIAgent](https://github.com/NousResearch/hermes-agent/blob/v1.1.1/run_agent.py) in a stoppable child process to capture complete results and provider errors.

| Boundary | Upgrade check |
| --- | --- |
| Startup | Set the trial home and unattended mode before imports. Pass the trial spec on stdin. Disable background review. |
| Model calls | Route Chat Completions through the gateway. Verify the private streaming hook still sees messages and errors before conversion to display text. |
| Tool calls | Match start and completion callbacks by ID. Recover rejected calls from conversation history. |
| Release | Read the [install stamp](../../python/harnesses/hermes/Dockerfile). Package metadata for 1.1.1 still reported 1.0.6. |

## State

- [Memory](https://github.com/NousResearch/hermes-agent/blob/v1.1.1/apps/docs/content/en/user-guide/features/memory.md) enters the prompt as a session-start snapshot. Record changes after each tool completion. Seed `MEMORY.md` within its 2,200-character limit.
- [Skills](https://github.com/NousResearch/hermes-agent/blob/v1.1.1/apps/docs/content/en/user-guide/features/skills.md) are filtered by platform and tools. Read offered names from the rendered index, including condensed categories. A successful `skill_view` records use.
