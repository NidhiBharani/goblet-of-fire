import type {
  ErrorEvent,
  LimitReached,
  MessageEvent,
  ModelCall,
  SessionEnded,
  Settings,
  ToolCall,
  TraceEvent,
} from '@goblet/contracts';

import { effortName, midSentence } from '../ui/words';
import { showCount } from './trace-figures';

/** The words for what the trace contract names. */

export const senders: Record<MessageEvent['sender'], string> = {
  system: 'From the harness',
  user: 'From the task',
  assistant: 'From the agent',
};

export const purposeGroups: Record<ToolCall['purpose_group'], string> = {
  files: 'Files',
  terminal: 'Terminal',
  web_search: 'Web search',
  code_execution: 'Code execution',
  other: 'Other',
};

export const callEndings: Record<
  Exclude<ModelCall['ending'], 'answered'>,
  { tone: 'bad' | 'warn'; label: string }
> = {
  refused_over_budget: { tone: 'bad', label: 'Refused over budget' },
  provider_fault: { tone: 'warn', label: 'Provider fault' },
  refused_by_model: { tone: 'bad', label: 'Refused by the model' },
  context_limit_passed: { tone: 'bad', label: 'Context limit passed' },
  invalid_request: { tone: 'bad', label: 'Invalid request' },
  cancelled: { tone: 'warn', label: 'Cancelled' },
};

export const limitUnits: Record<LimitReached['limit'], string> = {
  steps: 'steps',
  tokens: 'tokens',
  time: 'seconds',
};

export const faults: Record<ErrorEvent['fault'], string> = {
  harness: 'Harness fault',
  provider: 'Provider fault',
  container: 'Container fault',
};

export const sessionEndings: Record<SessionEnded['reason'], string> = {
  finished: 'Finished',
  limit_reached: 'Limit reached',
  error: 'Error',
  cancelled: 'Cancelled',
};

/** The settings a model call can have. One that was not sent is left to the model. */
export function listSettings({ temperature, thinking_effort, max_output_tokens }: Settings) {
  return [
    { name: 'Temperature', value: temperature },
    { name: 'Thinking effort', value: thinking_effort && effortName(thinking_effort) },
    { name: 'Max output tokens', value: max_output_tokens },
  ].map(({ name, value }) => ({
    name,
    value: typeof value === 'number' ? showCount(value) : (value ?? 'Model default'),
    isDefault: value === null,
  }));
}

/** The settings that were sent, in a line: "Temperature 0.2, thinking effort high". */
export function saySettings(settings: Settings): string {
  const sent = listSettings(settings).filter(({ isDefault }) => !isDefault);
  if (sent.length === 0) return 'Model defaults';
  const line = sent
    .map(({ name, value }) =>
      value === effortName('none')
        ? midSentence(value)
        : `${name.toLowerCase()} ${midSentence(value)}`,
    )
    .join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** What a tool call and its result have in common. */
export function callIdOf(event: TraceEvent): string | undefined {
  return event.type === 'tool_call' || event.type === 'tool_result' ? event.call_id : undefined;
}
