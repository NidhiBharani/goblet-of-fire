# Model gateway

The [gateway](../../docs/adr/0006-own-model-gateway-in-front-of-the-proxy-link.md) owns routing, model settings, budgets and call evidence. A trial receives a scoped token. Provider credentials stay outside the runner.

## Chat interface, port 3000

[Chat Completions](src/chat.controller.ts) returns streamed or whole replies from `POST /v1/chat/completions`. The bearer token must match the attempt and source network. [Issued settings](src/issued-settings.ts) override the requested model, temperature, thinking effort and output limit.

- **Routing.** [Canned mode](../canned-model/README.md) takes precedence. Live inference requires explicit enablement. [Routing](src/settings.ts) sends Luna through the [Responses adapter](src/responses.ts) and other models through the proxy link.
- **Budgets.** A call blocked by a budget returns 403. The reply that crosses the token limit can arrive before the next call is refused. [Cached input](src/reply.ts) counts once toward total usage. Interrupted calls may lack usage.
- **Errors.** Inspect the [error code](src/chat-error.ts) and the final stream event. Distinguish malformed requests, rejected tokens, exhausted retries and missing upstream configuration.

## Proxy request limits

Trial, chat, platform and judge calls share a [queue](src/proxy-queue.ts) with four slots by default. Retries rejoin after backoff. The silence timeout starts on dispatch and resets on each chunk. Attempt overrides take precedence over the saved link and the 1,800-second environment default.

## Control interface, port 3001

The orchestrator uses the [attempt API](src/attempts.controller.ts) on the control network.

| Request | Effect |
| --- | --- |
| `POST /attempts` | Issue a fresh token and budgets per attempt. |
| `POST /attempts/:id/task-steps` | Advance local limits. Repeating a position preserves its counters. |
| `GET /attempts/:id` | Read [calls, waits and stopping reasons](src/attempts.schema.ts). |
| `DELETE /attempts/:id/token` | Revoke access, stop open calls and return the final record. |
| `DELETE /attempts/:id` | Forget the record after saving it. |

Restarting loses in-memory tokens and records. A missing attempt after restart is a platform fault.

[Discovery](src/discovery.controller.ts) · [Rate limits](src/rate-limits.controller.ts) · [Health and status](src/status.controller.ts) · `pnpm --filter @goblet/gateway test`
