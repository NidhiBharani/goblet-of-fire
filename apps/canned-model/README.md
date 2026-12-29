# Canned model

A stand-in for the proxy link that gives scripted replies, so tests run a real harness for free and the same way each time (ADR-0008). It answers `POST /v1/chat/completions` (or the same under `/sessions/SESSION`, see Scripts) as an OpenAI-compatible provider does, streamed or not, and `GET /health`. It replaces the model only, never the harness. It needs no key and ignores any it is sent.

## The marker

A question picks its script by carrying this text anywhere in it:

```
[canned-model: NAME]
```

This is a contract. Harness scripts and fixture task versions are written against it.

- `NAME` is the script's file name without `.json`. Case matters; spaces around the name do not.
- Only messages with the role `user` are searched. The first marker in the conversation counts, and any later one is ignored.
- With no marker, the script `default` answers.
- A name no script has gets status 400 with the code `unknown_script`.

The canned model gives the reply whose place in the list is the number of assistant messages after the marker. The conversation says where it is, so sessions running at once each follow their own script, and a repeated call gets the same reply. When every reply has been given, the next call gets status 400 with the code `script_ended`.

## Scripts

A script is a JSON file. A script that is not valid stops the start and names the file.

```json
{
  "replies": [
    {
      "tool_calls": [{ "name": "write", "arguments": { "path": "total.txt", "content": "42" } }],
      "usage": { "prompt_tokens": 900, "completion_tokens": 30 }
    },
    { "text": "I wrote the file.", "usage": { "prompt_tokens": 950, "completion_tokens": 8 } }
  ],
  "repeat_last": false
}
```

Each reply is one of these:

| Field | What the caller gets |
|---|---|
| `text` | A plain text reply. |
| `tool_calls` | One or more tool calls, each with a `name` and `arguments`. A `text` beside them is said first. |
| `refusal` | This text, ending with the finish reason `content_filter`, which LiteLLM gives for a refusal from any provider. |
| `fault: "unreachable"` | The connection drops with no answer. |
| `fault: "silent"` | The connection stays open and nothing is ever said on it. |
| `fault: "cut_off"` | A stream that starts and then drops, part way through the reply. |
| `fault: "bad_key"` | Status 401, as when the key for the model is wrong. |
| `fault: "context_limit"` | Status 400 with the code `context_length_exceeded`. |
| `fault: "against_rules"` | Status 400 with LiteLLM's `ContentPolicyViolationError`: the provider's rules forbid the request. |
| `error` | The error spelled out in it: `status`, `message`, `type`, `param` and `code`. |

All but a fault and an error need `usage`, the tokens to report. A stream reports it only when the request sets `stream_options.include_usage`, as OpenAI does. Report a very large number to script an overspend.

All but a fault and an error can set `real_model`, the model behind the name asked for, and `cost_usd`. Both are reported as LiteLLM does: the model in the header `x-litellm-model-name`, and the cost in the header `x-litellm-response-cost`, or for a stream in `usage.cost`.

All but a fault and an error can set `reasoning`, the model's visible reasoning. It comes before the text as `reasoning_content`, the name LiteLLM gives it for every provider.

All but a fault and an error can set `rate_limited_for_seconds`. A session's first call for that reply gets status 429 with `retry-after`, which starts the time. Until it has passed, the session's calls for that reply get 429 with the time left. After that they get the reply, and the limit does not start again.

A caller must name its session to get a reply that has a rate limit, because sessions can send the very same request, as repeated trials of one task version do. There are two ways:

- In the address: `POST /sessions/SESSION/v1/chat/completions`. A harness pointed straight at the canned model gets the base address `http://canned-model:3000/sessions/SESSION/v1`, and needs no setting of its own.
- In the header `x-session-id`, for a caller that serves many sessions from one address, as the model gateway does. The address wins when both are there.

`SESSION` is any text that no other session uses while the canned model runs, so each attempt of a trial needs its own. Without a name the call gets status 400 with the code `session_required`. Replies with no rate limit need no name and ignore one.

`repeat_last: true` gives the last reply again for ever: a loop.

An `error` is for a test that points a harness straight at the canned model in place of the model gateway, and needs an answer only the gateway gives, such as a spent budget.

## Replies by model

`by_model` gives the models it names replies of their own, so that one question can pass on one model and fail on another:

```json
{
  "replies": [
    { "text": "The total is 41.", "usage": { "prompt_tokens": 1000, "completion_tokens": 10 } }
  ],
  "by_model": {
    "mistral-5-nano": {
      "replies": [
        { "text": "The total is 42.", "usage": { "prompt_tokens": 1000, "completion_tokens": 10 } }
      ]
    }
  }
}
```

The name is the `model` of the request, exactly: the name of the model entry, not `real_model`. A model that is not named gets the script's own `replies`, which every script needs. Each entry has `replies` and, if it needs it, `repeat_last`, both as above; nothing is shared between the entry and the script's own replies.

## Folders

`CANNED_MODEL_SCRIPTS` lists the folders to load, separated by commas. Folders inside them are not read. Script names must be unique across all of them, and one must be `default`. Scripts that name a harness's tools live in that harness's folder, and this service names no harness.

The scripts here fit any harness:

| Script | What it does |
|---|---|
| `default` | Answers "The total is 42.", the correct answer |
| `reasoning` | Shows its reasoning, then answers correctly |
| `wrong-answer` | Answers "The total is 41." |
| `first-model-only` | Answers "The total is 41." to `mistral-5-nano`, and correctly to any other model |
| `second-model-only` | Answers correctly to `mistral-5-nano`, and "The total is 41." to any other model |
| `overspend` | Reports 1,000,000 output tokens, past the largest token budget, then answers correctly |
| `rate-limit` | Is rate limited for 5 seconds, then answers correctly. The session must be named |
| `long-rate-limit` | The same for 20 seconds, to outlast a short time limit |
| `second-model-rate-limit` | The same for `mistral-5-nano` only. Any other model answers correctly at once |
| `second-model-unreachable` | Only mistral-5-nano fails to answer. Every other model answers correctly |
| `priced` | Calls a tool that does not exist, then answers correctly. Reports a cost of 0.1 USD and then 0.2 USD |
| `price-missing` | The same, but reports no cost for the answer |
| `unreachable` | Is down |
| `refusal` | Refuses |
| `context-limit` | Says that the conversation is past the context limit |

`overspend` spends on a call to a tool that does not exist. A harness answers that with an error and calls the model again, and that second call is the one a token budget refuses.

## In Compose

The service `canned-model` starts only when `CANNED_MODEL=1`. It is on the control network alone and publishes no port.
