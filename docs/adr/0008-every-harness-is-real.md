# Every harness the platform runs is a real one, starting with Pi

The harness is what the product measures, so the platform never runs a scripted stand-in for one, not even in its own tests. The smallest harness is Pi, a real, light coding agent that runs headless and talks to any OpenAI-compatible address; it is the first adapter and stays a supported harness beside Hermes and OpenCode. Tests stay free and repeatable by replacing the model, not the harness: the model gateway's upstream is a canned model that returns scripted replies, and those replies drive the real harness into the cases a test needs (a pass, a wrong answer, a loop, an overspend).

## Considered Options

- A fake harness that follows a script: faster to build, and it was the first plan, but it would let the adapter contract, the trace and the container limits pass tests without ever meeting a real harness.

## Consequences

Milestone 1 already carries a real harness and its runner image. A harness crash is tested by ending the real process, not by a script flag. The adapter test kit runs every adapter against the canned model.
