import type { ModelCall, TraceEvent } from '@goblet/contracts';

/** The time an attempt took, by its trace. */
export function measureTime(trace: TraceEvent[]): { ownMs: number; waitMs: number } {
  const calls = trace.filter((event) => event.type === 'model_call');
  const waitMs = calls.reduce((total, { rate_limit_wait_ms }) => total + rate_limit_wait_ms, 0);
  const starts = trace.map(({ time }) => Date.parse(time));
  // The time of a model call is when it began.
  const ends = calls.map(({ time, duration_ms }) => Date.parse(time) + duration_ms);
  const wholeMs = trace.length === 0 ? 0 : Math.max(...starts, ...ends) - Math.min(...starts);
  // Its own time leaves out what it spent waiting on a rate limit.
  return { ownMs: Math.max(wholeMs - waitMs, 0), waitMs };
}

/** Only a call the model replied to has tokens and a cost to report. */
export function hasReply({ ending }: ModelCall): boolean {
  return ending === 'answered' || ending === 'refused_by_model';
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
