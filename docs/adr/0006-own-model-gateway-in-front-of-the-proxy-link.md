# The platform has its own model gateway in front of the proxy link

Trial containers never call LiteLLM directly. They call a small gateway service of ours with a token that works for one trial only; the gateway applies the trial's settings, counts steps and tokens against its budgets, records every model call, waits out rate limits, and forwards to the one proxy link. We chose this over LiteLLM's own per-trial virtual keys because those need a key that can create keys, and a proxy the user brings may not grant that. The gateway needs only an ordinary key, and the real key never enters a container.

## Considered Options

- LiteLLM virtual keys with a cost cap: less code, but only works on a proxy we administer, and step counts and settings checks would still need a second place.

## Consequences

The gateway is the only service on both the control network and the trial networks; it is joined to each trial's own network (ADR-0007). The egress proxy joins trial networks too, but never the control network. Model call events in a trace come from the gateway, not from the adapter.
