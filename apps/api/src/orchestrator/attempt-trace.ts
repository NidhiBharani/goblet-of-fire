import { parseTraceEvent, type ModelCall, type TraceEvent } from '@goblet/contracts';
import type { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';

/**
 * The stored trace of one attempt. It joins what the container prints with the model calls the
 * gateway records, and knows how much of each it holds, so an orchestrator that starts again goes
 * on where the last one stopped.
 */
export class AttemptTrace {
  /** Lines waiting to be stored. */
  private waiting: TraceEvent[] = [];
  /** Printed events to pass over, because they are stored already. */
  private toSkip = 0;
  private lastMessage: string | null = null;

  private constructor(
    private readonly database: Database,
    private readonly attemptId: string,
    private printed: number,
    private calls: number,
    private timeLimit: boolean,
    private readonly hasGrown: () => Promise<void>,
  ) {}

  /** `hasGrown` is called each time more of the trace can be read. It is not waited for. */
  static async open(
    database: Database,
    attemptId: string,
    hasGrown: () => Promise<void>,
  ): Promise<AttemptTrace> {
    const stored = await database.traceEvent.findMany({ where: { attemptId } });
    const events = stored.map(({ event }) => parseTraceEvent(event));
    const calls = events.filter(({ type }) => type === 'model_call').length;
    const timeLimit = events.some(isTimeLimit);
    const printed = events.length - calls - (timeLimit ? 1 : 0);
    return new AttemptTrace(database, attemptId, printed, calls, timeLimit, hasGrown);
  }

  get isEmpty(): boolean {
    return this.printed + this.calls === 0;
  }

  /** The agent's last message, or null when it gave none. */
  get finalAnswer(): string | null {
    return this.lastMessage;
  }

  /** Call this before the container's lines are read again from the first. */
  startOver(): void {
    this.waiting = [];
    this.toSkip = this.printed;
    this.lastMessage = null;
  }

  /** Takes a line the container printed. Anything in it can print, so not every line is an event. */
  add(line: string): void {
    const event = readEvent(line);
    if (!event) return;
    if (event.type === 'message' && event.sender === 'assistant') this.lastMessage = event.text;
    if (this.toSkip > 0) this.toSkip -= 1;
    else this.waiting.push(event);
  }

  get hasWaiting(): boolean {
    return this.waiting.length > 0;
  }

  /**
   * Stores the waiting events with the model calls that are new. The gateway records a call before
   * the harness has the whole reply, so calls read after the lines hold all that led to them.
   */
  async store(calls: ModelCall[]): Promise<void> {
    const events = [...this.waiting];
    const newCalls = calls.slice(this.calls);
    await this.append(inOrder(events, newCalls));
    this.waiting = this.waiting.slice(events.length);
    this.printed += events.length;
    this.calls += newCalls.length;
  }

  /** Notes that the time limit has passed, once. No adapter knows of it. */
  async storeTimeLimit(seconds: number, step: number): Promise<void> {
    if (this.timeLimit) return;
    const time = new Date().toISOString();
    await this.append([{ type: 'limit_reached', time, limit: 'time', value: seconds, step }]);
    this.timeLimit = true;
  }

  private async append(events: TraceEvent[]): Promise<void> {
    if (events.length === 0) return;
    const { attemptId } = this;
    const first = this.printed + this.calls + (this.timeLimit ? 1 : 0) + 1;
    const placed = events.map((event, index) => ({ position: first + index, event }));
    await this.database.$transaction([
      this.database.traceEvent.createMany({
        data: placed.map(({ position, event }) => ({ attemptId, position, event: toJson(event) })),
      }),
      this.database.modelCall.createMany({
        data: placed.flatMap(({ position, event }) =>
          event.type === 'model_call' ? [{ attemptId, position, ...describeCall(event) }] : [],
        ),
      }),
    ]);
    void this.hasGrown();
  }
}

function readEvent(line: string): TraceEvent | undefined {
  try {
    const event = parseTraceEvent(JSON.parse(line));
    // Only the platform reports these, so one from inside the container is made up.
    return event.type === 'model_call' || isTimeLimit(event) ? undefined : event;
  } catch {
    return undefined;
  }
}

/** What the row of an agent's model call holds, beside its place (ADR-0012). */
function describeCall(call: ModelCall) {
  return {
    purpose: 'agent',
    modelAskedFor: call.settings_sent.model,
    realModel: call.real_model,
    inputTokens: call.input_tokens,
    outputTokens: call.output_tokens,
    costUsd: call.cost_usd,
    durationMs: call.duration_ms,
    rateLimitWaitMs: call.rate_limit_wait_ms,
    retries: call.retries,
    ending: call.ending,
  } as const;
}

function isTimeLimit(event: TraceEvent): boolean {
  return event.type === 'limit_reached' && event.limit === 'time';
}

/** Puts each call before the first event that is later than its beginning. */
function inOrder(events: TraceEvent[], calls: ModelCall[]): TraceEvent[] {
  const left = [...calls].sort((one, other) => Date.parse(one.time) - Date.parse(other.time));
  const merged: TraceEvent[] = [];
  for (const event of events) {
    while (left[0] && Date.parse(left[0].time) < Date.parse(event.time)) {
      merged.push(...left.splice(0, 1));
    }
    merged.push(event);
  }
  return [...merged, ...left];
}
