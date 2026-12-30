# Canned model

Run real harnesses with scripted replies. Set `CANNED_MODEL=1` and `ALLOW_LIVE_MODEL_CALLS=0` in the [local setup](../../README.md). [Compose](../../compose.yaml) keeps this service on the control network. It needs no provider key.

## The marker

Put `[canned-model: wrong-answer]` in a user message to select [wrong-answer.json](scripts/wrong-answer.json). The [first marker](src/conversation.ts) wins. Script names are case-sensitive. Without a marker, the first user message can match a script's `when_user_contains` rule. Otherwise [default](scripts/default.json) answers.

## Scripts

Add a JSON file to [scripts](scripts) or the relevant [harness folder](../../python/harnesses). `CANNED_MODEL_SCRIPTS` lists comma-separated directories. Startup rejects invalid scripts, duplicate names and a missing default.

```json
{
  "replies": [
    { "text": "The total is 42.", "usage": { "prompt_tokens": 900, "completion_tokens": 8 } }
  ]
}
```

The [chat endpoint](src/chat.controller.ts) accepts `POST /v1/chat/completions`. Assistant messages after the marker select the next reply. Use `repeat_last` to loop or `cycle_identical` to rotate replies for repeated requests. Streamed usage requires `stream_options.include_usage`.

| Test | Fixture |
| --- | --- |
| Compare exact request model names | [by_model](scripts/second-model-only.json) |
| Exercise tool calls and missing costs | [price-missing](scripts/price-missing.json) |
| Simulate a refusal or a dropped connection | [refusal](scripts/refusal.json) · [unreachable](scripts/unreachable.json) |
| Exercise 429 retries | [rate-limit](scripts/rate-limit.json) needs a unique `x-session-id` per attempt. A `/sessions/ID` path prefix takes priority. |

[Script schema](src/scripts.ts) · [Test suite](test) · `pnpm --filter @goblet/canned-model test`
