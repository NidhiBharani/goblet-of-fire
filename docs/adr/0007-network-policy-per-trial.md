# Each trial has its own network and one of three network policies

Trial containers must never reach each other, and most must not reach the internet. A single shared sandbox network cannot give both: blocking traffic between containers on it would also cut them off from the model gateway. So each trial gets its own internal network, joined only by its container, the model gateway and the egress proxy, and removed with the container. What the trial may reach beyond that is its network policy, one of three: **No internet** (the model gateway only, the default), **Limited** (the model gateway plus a list of allowed domains, enforced by the egress proxy) and **Internet** (any public address through the egress proxy, never the host, the control network or private address ranges). No policy allows container-to-container traffic.

## Considered Options

- One shared internal sandbox network: simpler, but trials could reach each other.
- Firewall rules on the host: strongest, but not portable across Docker Desktop and Linux, and the product must start with one command anywhere.

## Consequences

The task version states the policy it needs. The platform sets the widest policy allowed, and a task asking for more cannot run. The policy a trial ran with is recorded with its result. Anything other than No internet makes a result less repeatable, and the report says so.
