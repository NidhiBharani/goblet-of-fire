# Route Luna through the model gateway

The model gateway retains the access control, queue, budgets and call records in [ADR-0006](0006-own-model-gateway-in-front-of-the-proxy-link.md). It adds one direct destination for `gpt-6-luna`. [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) needs the Responses API for function calls with reasoning enabled. Harnesses continue to send Chat Completions requests. The gateway converts text and function calls, requests no response storage and translates replies and usage back to the harness format. The gateway owns the destination and reads `OPENAI_API_KEY` from its environment. Other models use the proxy link.

Live inference is disabled by default. Each chargeable run requires explicit user approval. The operator enables the gateway for the approved run only and restores the disabled setting afterwards. Automated tests use scripted replies or local HTTP servers. Canned mode takes precedence even when live credentials are present.
