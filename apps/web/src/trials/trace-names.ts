import type {
  ErrorEvent,
  LimitReached,
  MessageEvent,
  ModelCall,
  SessionEnded,
  ToolCall,
} from '@goblet/contracts';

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
