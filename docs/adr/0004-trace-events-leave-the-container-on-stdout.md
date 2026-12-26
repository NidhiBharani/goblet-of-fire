# Trace events leave the container on standard output

A trial container has no route to the API or the database. The adapter prints trace events as JSON lines on standard output and the orchestrator reads them from the container. This keeps the sandbox network down to one destination, the model gateway, and means a crashed harness still leaves every event it printed.

## Considered Options

- The runner posts events to the API: needs a route out of the sandbox and a credential inside it.
- The runner writes a file collected at the end: no live progress, and a killed container can lose it.
