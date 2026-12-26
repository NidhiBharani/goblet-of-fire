# Canned model

A stand-in for the proxy link that gives scripted replies, so tests run a real harness for free and the same way each time (ADR-0008). It answers `POST /v1/chat/completions` as an OpenAI-compatible provider does, streamed or not, and `GET /health`. It replaces the model only, never the harness. It needs no key and ignores any it is sent.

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
| `tool_calls` | One or more tool calls, each with a `name` and `arguments`. |
| `refusal` | This text, ending with the finish reason `content_filter`, which LiteLLM gives for a refusal from any provider. |
| `fault: "unreachable"` | The connection drops with no answer. |
| `fault: "context_limit"` | Status 400 with the code `context_length_exceeded`. |

All but a fault need `usage`, the tokens to report. A stream reports it only when the request sets `stream_options.include_usage`, as OpenAI does. Report a very large number to script an overspend.

All but a fault can set `rate_limited_for_seconds`. A session's first call for that reply gets status 429 with `retry-after`, which starts the time. When the time has passed, its next call gets the reply, and the limit is over.

Sessions that send the very same request, such as repeated trials of one task version, each wait out a limit of their own. A caller can name its session in the header `x-session-id`, and then only calls with that name count towards its limit. The name can be any text that no other session uses. Without the header, calls with the same body cannot be told apart: each refused call starts a limit, and each limit that clears lets one call through. That is right for sessions that wait as long as `retry-after` says and then call at once. A caller that tries again sooner, or much later, while others send the same request, needs the header.

`repeat_last: true` gives the last reply again for ever: a loop.

## Folders

`CANNED_MODEL_SCRIPTS` lists the folders to load, separated by commas. Folders inside them are not read. Script names must be unique across all of them, and one must be `default`. Scripts that name a harness's tools live in that harness's folder, and this service names no harness.

The scripts here fit any harness:

| Script | What it does |
|---|---|
| `default` | Answers "The total is 42.", the correct answer |
| `wrong-answer` | Answers "The total is 41." |
| `overspend` | Reports 1,000,000 output tokens, past the largest token budget, then answers correctly |
| `rate-limit` | Is rate limited for 5 seconds, then answers correctly |
| `unreachable` | Is down |
| `refusal` | Refuses |
| `context-limit` | Says that the conversation is past the context limit |

`overspend` spends on a call to a tool that does not exist. A harness answers that with an error and calls the model again, and that second call is the one a token budget refuses.

## In Compose

The service `canned-model` starts only when `CANNED_MODEL=1`. It is on the control network alone and publishes no port.
