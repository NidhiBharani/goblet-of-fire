# Egress proxy

The only way out of a trial's network, for a trial whose network policy is Limited or Internet (ADR-0007). It has two interfaces and keeps everything in memory.

## Proxy, port 3128

An ordinary HTTP proxy, on every trial network the orchestrator joins it to. It passes on requests for `http` addresses, and tunnels anything else with `CONNECT`, to any port. A request falls under the rule of the network it came on, and one from anywhere else is refused.

| Status | When |
|---|---|
| 400 | The request names no site |
| 403 | The rule or the address is not allowed. The body says which |
| 502 | It is allowed, but the site was not found or did not answer |

A site goes through when both of these hold:

- **The rule allows it.** Under Internet that is every site. Under Limited it is a name in the task version's list, exactly: not its subdomains, and not its address by number. A name that is not in the list is not looked up either.
- **It leads to a public address.** The name is looked up once, and only public addresses it gives are connected to. Never public, whatever the policy: private, link-local, loopback and every other range that is not given out on the internet, the networks this service is joined to, the host in `PUBLIC_URL`, and the ranges in `EGRESS_REFUSED_ADDRESSES`.

It sees which site a request goes to, not what is said over `https`.

## Control interface, port 3001

Only for the orchestrator. It listens only at `CONTROL_HOST`, the service's name on the egress control network, and refuses a caller from any other network.

| Call | What it does |
|---|---|
| `POST /rules` | Sets the rule of one attempt of a trial. `src/rules.schema.ts` has the body. `network` is the subnet of the attempt's own network. Answers 409 when the attempt or the network already has one |
| `GET /rules/ATTEMPT/requests` | What the attempt asked for so far: the time, the address and whether it was allowed. The first 10,000 are kept, and `left_out` counts the rest |
| `DELETE /rules/ATTEMPT` | Removes the rule with its record, and ends the connections still open under it. It can be repeated |

After a restart there are no rules, so nothing is let out, and every attempt gets 404: the platform lost it, and the agent did not fail.

## Tests

`apps/api/test/network-policies.test.ts` runs trials under each policy on the whole platform. Its stand-in sites are in 198.18.0.0/15, which is kept for tests and is no part of the internet or of a private network. `STAND_IN_SITES=1` makes that one range count as public. `compose.yaml` does not pass the setting on, so `.env` cannot switch it on, and it opens no other address.
