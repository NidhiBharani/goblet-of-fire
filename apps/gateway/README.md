# Model gateway

The checkpoint between trial containers and the proxy link (ADR-0006). It admits a call by its trial token, applies the trial's settings, keeps its budgets, retries, and records every call. It has two interfaces.

## Chat interface, port 3000

`POST /v1/chat/completions`, OpenAI-compatible, streamed or not, on every network the service joins. A harness gets the base address `http://gateway:3000/v1` and the trial token as its key. `GET /health` is here too.

The model, temperature, thinking effort and max output tokens sent on are the ones issued with the token. What the caller sent for them is dropped, in every spelling a provider is known to read. The rest of the request and the reply pass through as they are.

A caller can get these errors, besides the proxy link's own for a request it rejects:

| Status | Code                                          | When                                                                                   |
| ------ | --------------------------------------------- | -------------------------------------------------------------------------------------- |
| 401    | `invalid_trial_token`                         | The token is missing, unknown or revoked, or comes from a network that is not its own  |
| 400    | `invalid_request`                             | The body is not a chat request                                                         |
| 403    | `step_budget_reached`, `token_budget_reached` | The call would pass that budget                                                        |
| 502    | `provider_fault`                              | The proxy link failed, for a reason that is not in the request, and so did the retries |
| 503    | `proxy_link_not_set`                          | The platform has no proxy link address or key                                          |

A stream that fails part way ends with an event that holds the error.

## Control interface, port 3001

For the orchestrator. It listens only at `CONTROL_HOST`, the service's name on the control network, and refuses a caller from any other network.

| Call                             | What it does                                                                                                                                                                                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /attempts`                 | Issues a token for one attempt of a trial. `src/attempts.schema.ts` has the body. `network` is the subnet of the attempt's own network, and the token works from nowhere else. Answers `{ "trial_token": "..." }`, or 409 when the attempt already has one |
| `GET /attempts/ATTEMPT`          | The attempt's record so far, at any time                                                                                                                                                                                                                   |
| `DELETE /attempts/ATTEMPT/token` | Revokes the token, ends the calls still open and answers with the final record                                                                                                                                                                             |
| `DELETE /attempts/ATTEMPT`       | Forgets the attempt, once its record is saved. It also revokes the token, and can be repeated                                                                                                                                                              |
| `GET /status`                    | `{ "proxy_link": "set" }`, or `not_set`, or `canned_model`                                                                                                                                                                                                 |

A retried trial needs a new name and token for each attempt, so that each has its own budgets and marks.

In the record:

- `calls` holds `model_call` trace events, added at the end as each call ends.
- `rate_limit_wait_ms` counts up during a wait. Time in which several calls waited at once counts once.
- `over_budget` is `steps` or `tokens` once a call was refused, or once a reply took the tokens past the budget. The caller still gets that reply, because its size is known only at its end.
- `provider_fault` stays true once a call ended in one.
- `stopped_by_model` is `model_refused` or `out_of_context` while the last call ended that way.

The tokens of a call that was cancelled are not known, and do not count.

Everything is kept in memory. After a restart no token works and every attempt gets 404: the platform lost it, and the agent did not fail.
