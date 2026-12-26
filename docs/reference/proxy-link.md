# What the proxy link sends

The proxy link runs LiteLLM. These are the facts `apps/gateway` depends on, read from LiteLLM's source on its `main` branch on 2026-12-26 (latest release v1.115.1). No real proxy was called.

| Fact | Source |
|---|---|
| The `model` in a reply repeats the name asked for. The deployment behind it is in the header `x-litellm-model-name`. | `litellm/proxy/common_request_processing.py`, `_override_openai_response_model` and `_get_deployment_model_name` |
| The cost in USD is in the header `x-litellm-response-cost`, empty when it is not known. | the same file, `cost_headers` |
| A stream sends its headers before its cost is known. The setting `include_cost_in_streaming_usage`, off by default, makes the proxy report it with the stream's usage. The gateway reads `usage.cost`; with the setting off, a streamed call has no recorded cost. | `litellm/__init__.py` |
| A passed context limit is status 400. The code is `context_length_exceeded` or `400`, and the message then holds `ContextWindowExceededError`. | `litellm/exceptions.py`; `litellm/proxy/_types.py`, `openai_error_body_code` |
| A request against the provider's rules is status 400 with the code `400`. Only the message names it, with `ContentPolicyViolationError`. | the same two files |
| A key over its own budget is status 422 with the type `budget_exceeded`. A model name the proxy does not know is status 400, "Invalid model name". Neither is the harness's doing, so both are provider faults. | `litellm/__init__.py`, `budget_exceeded_status_code`; `litellm/proxy/route_llm_request.py` |
| An error after a stream has begun is an event `data: {"error": {...}}`, with the status as its code. | `litellm/proxy/proxy_server.py`, `async_data_generator` |

What Pi sends (`@earendil-works/pi-ai` 1.12.0, `dist/api/openai-completions.js`): streamed calls that ask for usage, `max_completion_tokens` or `max_tokens`, and thinking effort as `reasoning_effort`, `reasoning`, `thinking`, `enable_thinking` or `chat_template_kwargs`, depending on the model's entry. It finds a passed context limit by the provider's words (`dist/utils/overflow.js`), so the gateway passes those on unchanged.
