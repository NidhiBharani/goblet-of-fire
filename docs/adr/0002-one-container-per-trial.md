# One temporary container per trial, started only by the orchestrator

Each trial runs in its own Docker container that is deleted afterwards, so no files or memory can leak into the next trial. Only the orchestrator may start containers, and it reaches Docker through a socket proxy with an allowlist, never the raw socket. The API has no Docker access at all, so a bug in a request handler cannot start or reach a container.

## Considered Options

- A long-lived worker pool that resets a workspace between trials: faster, but isolation would depend on the reset being complete.
- Mounting the Docker socket into the API: simpler, but it gives the internet-facing service control of the host.

## Consequences

Shared memory mode is the one exception: its memory lives outside the container, and it gives no verdict.
