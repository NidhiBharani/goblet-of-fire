import type { ModelCall, TraceEvent } from '@goblet/contracts';

/** What an attempt took, added up from its trace. */
export interface Figures {
  /** Its own time, without what it spent waiting on a rate limit. */
  ownMs: number;
  waitMs: number;
  /** Null when a reply did not say. */
  tokens: number | null;
  costUsd: number | null;
}

export function addUp(trace: TraceEvent[]): Figures {
  const calls = trace.filter((event) => event.type === 'model_call');
  const waitMs = sum(calls.map(({ rate_limit_wait_ms }) => rate_limit_wait_ms));
  const starts = trace.map(({ time }) => Date.parse(time));
  // The time of a model call is when it began.
  const ends = calls.map(({ time, duration_ms }) => Date.parse(time) + duration_ms);
  const wholeMs = trace.length === 0 ? 0 : Math.max(...starts, ...ends) - Math.min(...starts);
  const replies = calls.filter(hasReply);
  return {
    ownMs: Math.max(wholeMs - waitMs, 0),
    waitMs,
    tokens: sumOfKnown(replies.flatMap((call) => [call.input_tokens, call.output_tokens])),
    costUsd: sumOfKnown(replies.map(({ cost_usd }) => cost_usd)),
  };
}

/** Only a call the model replied to has tokens and a cost to report. */
export function hasReply({ ending }: ModelCall): boolean {
  return ending === 'answered' || ending === 'refused_by_model';
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** One that is not known makes the sum unknown. */
function sumOfKnown(values: (number | null)[]): number | null {
  const known = values.filter((value) => value !== null);
  return known.length < values.length || known.length === 0 ? null : sum(known);
}

/** As 0:09, from the start of the trace. */
export function showOffset(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

/** As 12 ms, 0.4 s, 58 s or 2 min 5 s. */
export function showDuration(ms: number): string {
  if (ms < 100) return `${String(Math.round(ms))} ms`;
  if (ms < 9_950) return `${(ms / 1000).toFixed(1)} s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${String(seconds)} s`;
  return `${String(Math.floor(seconds / 60))} min ${String(seconds % 60)} s`;
}

export function showCount(value: number): string {
  return value.toLocaleString('en');
}

export function showCost(usd: number): string {
  return `$${usd.toFixed(usd > 0 && usd < 0.001 ? 6 : 3)}`;
}
