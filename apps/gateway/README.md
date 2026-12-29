# Model gateway

The checkpoint between trial containers and the proxy link (ADR-0006). It admits a call by its trial token, applies the trial's settings, keeps its budgets, retries, and records every call. It has two interfaces.

## Chat interface, port 3000

`POST /v1/chat/completions`, OpenAI-compatible, streamed or not, on every network the service joins. A harness gets the base address `http://gateway:3000/v1` and the trial token as its key. `GET /health` is here too.

The model, temperature, thinking effort and max output tokens sent on are the ones issued with the token. What the caller sent for them is dropped, in every spelling a provider is known to read. The rest of the request and the reply pass through as they are.

A caller can get these errors, besides the proxy link's own for a request it rejects:

| Status | Code | When |
|---|---|---|
| 401 | `invalid_trial_token` | The token is missing, unknown or revoked, or comes from a network that is not its own |
| 400 | `invalid_request` | The body is not a chat request |
| 403 | `step_budget_reached`, `token_budget_reached` | The call would pass that budget |
| 502 | `provider_fault` | The proxy link failed, for a reason that is not in the request, and so did the retries |
| 503 | `proxy_link_not_set` | The platform has no proxy link address or key |

A stream that fails part way ends with an event that holds the error.

## Proxy request limits

The gateway runs four upstream requests at a time by default. Trial, chat, platform and judge calls share the same queue. A slot lasts until the response ends or the client cancels. Retries rejoin the queue after backoff. Discovery and health checks run independently.

The control interface accepts optional `timeout_seconds` on an attempt. It overrides `link.limits.timeoutSeconds` for the attempt. Absent values inherit `PROVIDER_SILENCE_SECONDS` (1,800 seconds). The proxy timeout applies while waiting for the response or the next stream chunk. The queue uses the latest saved concurrency revision it has seen. Older attempts cannot undo a newer limit.

## Control interface, port 3001

For the orchestrator. It listens only at `CONTROL_HOST`, the service's name on the control network, and refuses a caller from any other network.

| Call | What it does |
|---|---|
| `POST /attempts` | Issues a token for one attempt of a trial. `src/attempts.schema.ts` has the body. `network` is the subnet of the attempt's own network, and the token works from nowhere else. Answers `{ "trial_token": "..." }`, or 409 when the attempt already has one |
| `POST /attempts/ATTEMPT/task-steps` | Starts the next numbered TaskStep with optional local model call and token limits. Redelivery of the same position leaves its counters intact. The token and shared budgets last for the whole Attempt. |
| `GET /attempts/ATTEMPT` | The attempt's record so far, at any time |
| `DELETE /attempts/ATTEMPT/token` | Revokes the token, ends the calls still open and answers with the final record |
| `DELETE /attempts/ATTEMPT` | Forgets the attempt, once its record is saved. It also revokes the token, and can be repeated |
| `GET /rate-limits` | `{ "models": [...] }`: the models that a call waits on a rate limit of, until that wait has passed. The orchestrator starts no trial of an experiment on them meanwhile |
| `POST /status/proxy-link` | Takes `{ "link": ... }` as an attempt does, and says whether that proxy link answers a request for its model list, as `{ "reachable": true }` or `false`. No model is called. |
| `GET /status` | `{ "proxy_link": "set" }`, or `not_set`, or `canned_model` |

A retried trial needs a new name and token for each attempt, so that each has its own budgets and marks.

In the record:

- `calls` holds `model_call` trace events, added at the end as each call ends.
- `rate_limit_wait_ms` counts up during a wait. Time in which several calls waited at once counts once.
- `over_budget` is `steps` or `tokens` once a call was refused, or once a reply took the tokens past the budget. The caller still gets that reply, because its size is known only at its end.
- `task_step` records the current position, when it started, the rate limit wait accumulated before it and whether a local limit caused the stop.
- `provider_fault` says why, once a call ended in one: `proxy_link_not_set` or `proxy_link_failed`.
- `stopped_by_model` is `model_refused` or `out_of_context` while the last call ended that way.

The tokens of a call that was cancelled are not known, and do not count.

Everything is kept in memory. After a restart no token works and every attempt gets 404: the platform lost it, and the agent did not fail.
