[Wiki](../README.md) / [Model adapter](../wiki/extend.md#model-adapter-interface) / **Proxy link**

# What the proxy link sends

The [gateway](../../apps/gateway/src/proxy-link.ts) sends Chat Completions to a LiteLLM proxy. The [direct Luna route](../adr/0019-luna-responses.md) uses Responses.

## Read a call

| Question | [Reply fields](../../apps/gateway/src/reply.ts) |
| --- | --- |
| Which model answered? | Prefer `x-litellm-model-name`. The body’s `model` may repeat the requested alias. |
| What did it cost? | Prefer `usage.cost` in USD, then `x-litellm-response-cost`. An empty header means unknown. Streams can report cost after headers. |
| How many tokens? | Add `usage.prompt_tokens` and `usage.completion_tokens`. Cached input is already included. |
| How many were cached? | Within `usage`, read `prompt_tokens_details.cached_tokens`, then `cached_tokens`, then `cache_read_input_tokens`. Keep counts from zero through total input. |

If the provider omits cost, [Goblet uses plan or pinned rates](../../apps/api/src/experiments/priced-calls.ts) where usage is available. Without a cache count, all input uses the regular rate.

## Interpret a failure

| Signal | [Gateway classification](../../apps/gateway/src/failure.ts) |
| --- | --- |
| 400 with `context_length_exceeded` or `ContextWindowExceededError` | Context limit reached |
| 400 with `ContentPolicyViolationError` | Model refusal |
| 422 with `budget_exceeded` or 400 with “Invalid model name” | Provider fault |
| 429 | Rate limited. Check `Retry-After`. |
| Stream event `data: {"error": {...}}` | Classify using the embedded code. [Retries stop](../../apps/gateway/src/model-calls.ts) once reply bytes reach the caller. |

<details>
<summary><strong>Protocol sources and Pi compatibility</strong></summary>

The original review inspected LiteLLM’s `main` source on 2026-12-26, with v1.115.1 as release context. It used no live proxy.

| Source under `litellm/` | What to check |
| --- | --- |
| `proxy/common_request_processing.py` | `_override_openai_response_model`, `_get_deployment_model_name`, `cost_headers` |
| `litellm_core_utils/streaming_handler.py` | `_stamp_usage_cost` |
| `exceptions.py` and `proxy/_types.py` | `openai_error_body_code` and error messages |
| `__init__.py` and `proxy/route_llm_request.py` | `budget_exceeded_status_code` and invalid model names |
| `proxy/proxy_server.py` | `async_data_generator` stream errors |

In `@earendil-works/pi-ai` 1.12.0, `dist/api/openai-completions.js` requests streaming usage and sends `max_completion_tokens` or `max_tokens`. Reasoning can arrive as `reasoning_effort`, `reasoning`, `thinking`, `enable_thinking` or `chat_template_kwargs`. The [gateway applies issued values](../../apps/gateway/src/issued-settings.ts). Pi’s `dist/utils/overflow.js` relies on provider wording for context limits.

</details>

[Call tests](../../apps/gateway/test/calls.test.ts) · [Cached usage tests](../../apps/gateway/test/cache-usage.test.ts)
