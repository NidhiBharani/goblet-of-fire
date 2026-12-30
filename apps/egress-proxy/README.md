# Egress proxy

The [orchestrator](../../docs/adr/0007-network-policy-per-trial.md) attaches this proxy to trials with outside access. Each attempt has its own subnet and policy.

## Proxy, port 3128

The [HTTP proxy](src/proxy.ts) forwards HTTP requests and tunnels HTTPS with `CONNECT`. It records the destination and decision. Encrypted content stays inside the tunnel.

1. [Match the source network](src/rules.ts). **Limited** accepts exact domain names only. Subdomains need separate entries. **Internet** allows public destinations.
2. [Filter resolved addresses](src/destinations.ts). Exclude private and reserved ranges, attached networks, the platform host and `EGRESS_REFUSED_ADDRESSES`. Connect using the approved address.

A missing destination returns 400, a denied request 403 and an unreachable destination 502.

## Control interface, port 3001

The [control API](src/rules.controller.ts) uses the dedicated egress control network.

| Request | Effect |
| --- | --- |
| `POST /rules` | Register the [rule](src/rules.schema.ts). Duplicate attempts or subnets return 409. |
| `GET /rules/:id/requests` | Return the first 10,000 records. `left_out` counts the rest. |
| `DELETE /rules/:id` | Close connections and remove the rule and its records. |

Restarting clears all rules and denies access until the orchestrator installs new ones.

## Tests

[Network policy tests](../api/test/network-policies.test.ts) use simulated sites in the reserved test range. [Compose](../../compose.yaml) leaves that test mode disabled.
