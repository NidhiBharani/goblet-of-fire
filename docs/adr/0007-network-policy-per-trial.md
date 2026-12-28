# Each trial has its own network and one of three network policies

Trial containers must never reach each other, and most must not reach the internet. A single shared sandbox network cannot give both: blocking traffic between containers on it would also cut them off from the model gateway. So each trial gets its own internal network, joined only by its container, the model gateway and the egress proxy, and removed with the container. What the trial may reach beyond that is its network policy, one of three: **No internet** (the model gateway only, the default), **Limited** (the model gateway plus a list of allowed domains, enforced by the egress proxy) and **Internet** (any public address through the egress proxy, never the host, the control network or private address ranges). No policy allows container-to-container traffic.

## How the egress proxy is wired

The egress proxy needs a way out, and the orchestrator needs to tell it each trial's policy. Neither may open a path from a trial to the platform's own services, so the proxy is never on the control network. Beside the control network and the per-trial networks there are two more fixed networks:

- The **egress network**, the only network with a route to public addresses. Only the egress proxy joins it.
- The **egress control network**, internal, joined only by the orchestrator and the egress proxy. Over it the orchestrator sets and removes a trial's rule (its policy and allowed domains) and reads back the requests the proxy allowed and refused. This control interface does not answer on a trial's network or on the egress network.

The proxy tells trials apart by the trial network a request arrives on. It refuses every private, link-local and platform address as a destination, whatever the policy.

## Considered Options

- The egress proxy on the control network, like the model gateway: one network fewer, but a fault in the proxy could then carry a trial's request to the database or the API.

- One shared internal sandbox network: simpler, but trials could reach each other.
- Firewall rules on the host: strongest, but not portable across Docker Desktop and Linux, and the product must start with one command anywhere.

## Consequences

An internal Docker network still gives the machine itself an address, and through it a container reaches every port the machine publishes, the platform's own included. So each trial's network uses the gateway mode `isolated`, which leaves the machine off it. That needs Docker Engine 28. The egress control network uses it too: some Docker installations pass packets between their networks, and a service on the control network would otherwise appear there with the machine's address.

The task version states the policy it needs. The platform sets the widest policy allowed, and a task asking for more cannot run. The policy a trial ran with is recorded with its result. Anything other than No internet makes a result less repeatable, and the report says so.
