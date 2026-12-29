# Model families

Exported from Agent-Evals-PRD.xlsx. The workbook is the source; do not edit here.

| Model families |  |  |  |  |  |  |
|---|---|---|---|---|---|---|
| From the providers' documentation, 25 December 2026. Not yet confirmed with real calls. |  |  |  |  |  |  |
| Family | Models | Temperature | Thinking effort | Tool calls | Context / output | Source |
| Mistral | mistral-large-4 | 0 to 1.5. | low, medium, high (default high) | Yes | 1,048,576 / 262,144 | https://docs.mistral.ai/openapi.yaml https://docs.mistral.ai/inference/conversations/reasoning |
| Mistral | mistral-medium-3-5, mistral-medium-3.5, mistral-small-2603 | 0 to 1.5. | none, high | Yes | 262,144 / 262,144 | https://docs.mistral.ai/openapi.yaml https://docs.mistral.ai/inference/conversations/reasoning |
| Mistral | other mistral-large, medium, small | 0 to 1.5. | Unknown: look up per model | Yes | Read from the proxy | https://docs.mistral.ai/openapi.yaml |
| Mistral | mistral-5-nano | Use the proxy setting. | low, max (tested proxy settings) | Yes | 1,048,576 / 131,072 | https://docs.mistral.ai/models/model-cards/mistral-5-nano |
| Qwen | qwen4-max, qwen4-35b-a3b | 0 to below 2. | none, low, high, xhigh (default high) | Yes | 991,808 / 131,072 | https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions |
| Qwen | qwen3.8-max, qwen3.8-flash | 0.6 to below 2. Lower values are raised to 0.6. | low, medium, xhigh (default xhigh) | Yes | 991,808 / 131,072 | https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions |
| Claude (4.7 and later) | claude-opus-5-6, claude-opus-5-5, claude-sonnet-5-6, claude-haiku-5-5 | Fixed at 1. Another value is an error. | low, medium, high, xhigh, max (default medium) | Yes | 1,000,000 / 128,000 | https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration https://platform.claude.com/docs/en/build-with-claude/effort |
| Claude (4.7 and later) | claude-fable-5, claude-mythos-5, claude-opus-5, claude-sonnet-5, claude-opus-4-7, claude-opus-4-8 | Fixed at 1. Another value is an error. | low, medium, high, xhigh, max (default high) | Yes | 1,000,000 / 128,000 | https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration https://platform.claude.com/docs/en/build-with-claude/effort |
| OpenAI GPT-6 | gpt-6.3-astra | Cannot be set. Sending it is an error. | low, medium, high, xhigh (default medium) | Yes, but Chat Completions support is not stated | 922,000 / 128,000 | https://developers.openai.com/api/docs/guides/latest-model/gpt-6.2-astra.md https://developers.openai.com/api/docs/guides/reasoning.md https://developers.openai.com/api/docs/models/gpt-6.3-astra.md |
| OpenAI GPT-6 | gpt-6-luna | 0 to 2, only with thinking effort none. Otherwise an error. | none, low, medium, high, xhigh, max (default medium) | Yes. Needs the Responses API unless effort is none | 922,000 / 128,000 | https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra.md https://developers.openai.com/api/docs/models/gpt-6-luna.md |
| OpenAI GPT-6 | gpt-6-astra, gpt-6.1-sol, gpt-6.2-astra, gpt-6.2-sol | Cannot be set. Sending it is an error. | low, medium, high, xhigh (default medium) | Yes, through the Responses API only | 922,000 / 128,000 | https://developers.openai.com/api/docs/guides/latest-model/gpt-6.2-astra.md https://developers.openai.com/api/docs/guides/reasoning.md |
| Gemini 4 | gemini-4-carbon | Cannot be set. It is ignored silently. | low, medium, high (default medium) | Yes | 1,048,576 / 65,536 | https://ai.google.dev/api/generate-content https://ai.google.dev/gemini-api/docs/thinking https://ai.google.dev/gemini-api/docs/models/gemini-4-neon |
| Gemini 4 | gemini-helium | Cannot be set. It is ignored silently. | minimal, low, medium, high, xhigh (default high) | Yes | 1,048,576 / 65,536 | https://ai.google.dev/api/generate-content https://ai.google.dev/gemini-api/docs/thinking https://ai.google.dev/gemini-api/docs/models/gemini-4-neon |
| Gemini 4 | gemini-4-neon, gemini-4-hydrogen | Cannot be set. It is ignored silently. | low, medium, high, xhigh (default high) | Yes | 1,048,576 / 65,536 | https://ai.google.dev/api/generate-content https://ai.google.dev/gemini-api/docs/thinking https://ai.google.dev/gemini-api/docs/models/gemini-4-neon |
