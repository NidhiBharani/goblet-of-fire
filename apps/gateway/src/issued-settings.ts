import type { Settings } from '@goblet/contracts';

/**
 * Every field with which a request can choose a setting the platform issues, or which model
 * answers and where. Providers spell thinking effort in many ways.
 */
const notTheCallers = new Set([
  'timeout',
  'timeout_seconds',
  'request_timeout',
  'temperature',
  'max_tokens',
  'max_completion_tokens',
  'max_output_tokens',
  'reasoning_effort',
  'reasoning',
  'thinking',
  'thinking_budget',
  'thinking_token_budget',
  'enable_thinking',
  'chat_template_kwargs',
  'chat_template_args',
  'model',
  'models',
  'route',
  'fallbacks',
  'context_window_fallbacks',
  'content_policy_fallbacks',
  'custom_llm_provider',
  'api_base',
  'base_url',
  'api_key',
  'user_config',
  'mock_response',
  'extra_body',
]);

/** The caller's request with the issued settings in place of its own. The rest is unchanged. */
export function applySettings(
  request: Record<string, unknown>,
  settings: Settings,
  parameter: string,
) {
  const { model, temperature, thinking_effort, max_output_tokens } = settings;
  return {
    ...Object.fromEntries(
      Object.entries(request).filter(([name]) => name !== parameter && !notTheCallers.has(name)),
    ),
    model,
    ...(temperature !== null && { temperature }),
    ...(thinking_effort !== null && { [parameter]: thinking_effort }),
    ...(max_output_tokens !== null && { max_tokens: max_output_tokens }),
  };
}
