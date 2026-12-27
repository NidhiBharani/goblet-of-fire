# A model call has its own row beside its trace event

Spend, steps and tokens are summed over hundreds of trials, and a trace is stored as JSON that can only be read whole, by attempt (ADR-0009). That ADR says a value that is searched or summed gets its own column, so each model call has a row in `ModelCall`: its attempt and place in the trace, its purpose, the model asked for, the real model, tokens, cost, duration, rate-limit wait, retries and ending. The orchestrator writes it in the same transaction as the trace event. The trace event stays the evidence; the row is what sums and filters read.

Purpose is `agent` for every call so far. Judge, pilot runs, model tests, web drafts, chats and API calls will be further values. Retries are not a purpose: they are the calls of an attempt that was not its trial's last, which the attempt already says.

## Considered Options

- Read every trace and add up in the API: hundreds of whole traces, with every message and tool result, for one number.
- Totals on the attempt: enough for spend, but not to split by purpose or model, nor to find the calls that waited on a rate limit.

## Consequences

- The cost is a decimal, so a sum of many small costs is exact.
- A figure that a call did not report is empty in its row and makes a total unknown, never zero. The one exception is a call refused over a budget: it never reached the model, so it is known to have used nothing.
- The migration copies the calls of existing traces. It finds them by how the event's text begins, because PostgreSQL refuses to take any value out of an event that holds a NUL.
- A trace event and its row must agree, so nothing else writes either.
