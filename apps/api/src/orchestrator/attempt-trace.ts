import { observeRealModel, sameRealModel } from '../models/versions.js';
import {
  parseTraceEvent,
  type ModelCall,
  type TraceEvent,
  type TaskStepInput,
  type TaskStepEnded,
  type LimitReached,
} from '@goblet/contracts';
import type { Database } from '../database/database.js';
import { leftOutSchema } from '../trials/failures.schema.js';
import { toJson } from '../database/to-json.js';
import type { Prisma } from '../generated/prisma/client.js';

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
  /** The time of the last event printed. */
  private lastPrintedAt = -Infinity;
  private lastMessage: string | null = null;
  private skipped = 0;
  private pausedMs = 0;
  private limit: LimitReached | undefined;
  position = 0;
  introducedFiles: string[] = [];
  prompt: string | null = null;
  stepStartedAt: number | undefined;
  boundary: TaskStepEnded | undefined;
  /** When each tool was last called, by the id of the call. */
  private calledAt = new Map<string, number>();

  /** How long the tool of a result took. Where the harness does not say, the time since its call. */
  private toolMs(event: TraceEvent): number | null {
    if (event.type === 'tool_call') this.calledAt.set(event.call_id, Date.parse(event.time));
    if (event.type !== 'tool_result') return null;
    const endedAt = Date.parse(event.time);
    return (
      event.duration_ms ?? Math.max(endedAt - (this.calledAt.get(event.call_id) ?? endedAt), 0)
    );
  }

  private observe(events: TraceEvent[]) {
    for (const event of events) {
      if (event.type === 'task_step_started') {
        if (this.boundary)
          this.pausedMs += Math.max(0, Date.parse(event.time) - Date.parse(this.boundary.time));
        this.boundary = undefined;
        this.position = event.position;
        this.introducedFiles = event.introduced_files ?? [];
        this.prompt = null;
        this.stepStartedAt = Date.parse(event.time);
      }
      if (event.type === 'message' && event.sender === 'user') this.prompt ??= event.text;
      if (event.type === 'task_step_ended') this.boundary = event;
      if (event.type === 'task_step_skipped') this.skipped++;
      if (event.type === 'limit_reached') this.limit = event;
    }
  }

  /** Grade service work between instructions does not consume the harness's time. */
  activeMs(start: number, end: number, wait: number, resumedAt?: number) {
    const paused = this.boundary
      ? Math.max(0, (resumedAt ?? end) - Date.parse(this.boundary.time))
      : 0;
    return end - start - wait - this.pausedMs - paused;
  }

  get timedOut() {
    return this.timeLimit;
  }

  async noteLimit(limit: LimitReached) {
    if (this.limit) return;
    await this.append([limit]);
    // Added only after all the container's lines have been read.
    this.printed++;
  }

  async skip(steps: TaskStepInput[], reason: string) {
    if (this.skipped) return;
    const time = new Date().toISOString();
    await this.append(
      steps.slice(this.position).map(({ position, session }) => ({
        type: 'task_step_skipped',
        time,
        position,
        session,
        reason,
      })),
    );
  }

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
    const stored = await database.traceEvent.findMany({
      where: { attemptId },
      orderBy: { position: 'asc' },
    });
    const events = stored.map(({ event }) => parseTraceEvent(event));
    const calls = events.filter(({ type }) => type === 'model_call').length;
    const timeLimit = events.some(isTimeLimit);
    const printed =
      events.length -
      calls -
      (timeLimit ? 1 : 0) -
      events.filter((e) => e.type === 'task_step_skipped').length;
    const trace = new AttemptTrace(database, attemptId, printed, calls, timeLimit, hasGrown);
    trace.observe(events);
    for (const event of events) trace.toolMs(event);
    return trace;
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
    if (event.type === 'session_started' || event.type === 'task_step_started')
      this.lastMessage = null;
    if (event.type === 'message' && event.sender === 'assistant') this.lastMessage = event.text;
    this.lastPrintedAt = Date.parse(event.time);
    if (this.toSkip > 0) this.toSkip -= 1;
    else this.waiting.push(event);
  }

  get hasWaiting(): boolean {
    return this.waiting.length > 0;
  }

  /**
   * Stores the waiting events of a container that still runs, with the model calls whose place is
   * known, and returns what `read` gave. The gateway records a call before the harness has the
   * whole reply, so calls read after the lines hold all that led to them. A call later than every
   * line so far waits: lines from before it may still be on their way.
   */
  async storeSoFar<T extends { calls: ModelCall[] }>(read: () => Promise<T>): Promise<T> {
    const events = [...this.waiting];
    const { lastPrintedAt } = this;
    const record = await read();
    const placed = record.calls.findLastIndex(({ time }) => Date.parse(time) < lastPrintedAt) + 1;
    await this.store(events, record.calls.slice(0, placed));
    return record;
  }

  /** Stores the rest, once every line and every model call is there. */
  async storeRest(calls: ModelCall[]): Promise<void> {
    await this.store([...this.waiting], calls);
  }

  /** Stores the first of the waiting events with those of the calls that are new. */
  private async store(events: TraceEvent[], calls: ModelCall[]): Promise<void> {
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
    const first = this.printed + this.calls + this.skipped + (this.timeLimit ? 1 : 0) + 1;
    const limits = events.flatMap((event) =>
      event.type === 'model_call' && event.rate_limit_wait_ms > 0 ? [event] : [],
    );
    const placed = events.map((event, index) => ({
      position: first + index,
      event,
      toolMs: this.toolMs(event),
    }));
    const calls = placed.flatMap(({ position, event }) =>
      event.type === 'model_call'
        ? [{ attemptId, position, at: event.time, ...describeCall(event) }]
        : [],
    );
    const limited = await this.describeLimits(limits);
    await this.database.$transaction(async (tx) => {
      // A cancelled runner can still print. Order tool output with the cancellation transaction.
      if (placed.some(({ event }) => event.type === 'tool_result')) {
        await tx.$executeRaw`
          SELECT 1 FROM "Trial"
          WHERE "id" = (SELECT "trialId" FROM "Attempt" WHERE "id" = ${attemptId}::uuid)
          FOR SHARE`;
        const { trial } = await tx.attempt.findUniqueOrThrow({
          where: { id: attemptId },
          select: { trial: { select: { leftOut: true } } },
        });
        if (leftOutSchema.parse(trial.leftOut).some((item) => item.what === 'tool_output')) {
          for (const item of placed)
            if (item.event.type === 'tool_result') item.event = { ...item.event, output: '' };
        }
      }
      await tx.traceEvent.createMany({
        data: placed.map(({ event, ...row }) => ({ attemptId, ...row, event: toJson(event) })),
      });
      if (!calls.length) return;
      await tx.runEvent.createMany({ data: limited });
      const { trial } = await tx.attempt.findUniqueOrThrow({
        where: { id: attemptId },
        select: { trial: { select: { pilot: true } } },
      });
      const purpose = trial.pilot ? 'pilot' : 'agent';
      await tx.modelCall.createMany({ data: calls.map((call) => ({ ...call, purpose })) });
      for (const { modelAskedFor, realModel } of calls) {
        if (!realModel || realModel.includes('\0') || !realModel.isWellFormed()) continue;
        const model = await tx.modelEntry.findUnique({
          where: { name: modelAskedFor },
          include: { currentVersion: { select: { realModel: true } } },
        });
        if (model?.currentVersion && !sameRealModel(model.currentVersion.realModel, realModel))
          await observeRealModel(tx, model.id, realModel);
      }
    });
    this.observe(events);
    void this.hasGrown();
  }

  /** A run event for each call that waited on a rate limit, if the trial is in an experiment. */
  private async describeLimits(calls: ModelCall[]): Promise<Prisma.RunEventCreateManyInput[]> {
    if (calls.length === 0) return [];
    const { trialId, trial } = await this.database.attempt.findUniqueOrThrow({
      where: { id: this.attemptId },
      select: { trialId: true, trial: { select: { run: { select: { experimentId: true } } } } },
    });
    const { run } = trial;
    if (!run) return [];
    return calls.map(({ time, settings_sent, rate_limit_wait_ms }) => ({
      ...run,
      trialId,
      type: 'rate_limited',
      at: time,
      model: settings_sent.model,
      lastedMs: rate_limit_wait_ms,
    }));
  }
}

export function readEvent(line: string): TraceEvent | undefined {
  try {
    const event = parseTraceEvent(JSON.parse(line));
    // Only the platform reports these, so one from inside the container is made up.
    return event.type === 'model_call' || event.type === 'task_step_skipped' || isTimeLimit(event)
      ? undefined
      : event;
  } catch {
    return undefined;
  }
}

/** What the row of any model call holds of its record (ADR-0012). Whose call it is, the caller adds. */
export function describeCall(call: ModelCall) {
  return {
    modelAskedFor: call.settings_sent.model,
    realModel: call.real_model,
    inputTokens: call.input_tokens,
    cachedInputTokens: call.cached_input_tokens ?? null,
    outputTokens: call.output_tokens,
    costUsd: call.cost_usd,
    durationMs: call.duration_ms,
    rateLimitWaitMs: call.rate_limit_wait_ms,
    retries: call.retries,
    ending: call.ending,
  };
}

function isTimeLimit(event: TraceEvent): boolean {
  return event.type === 'limit_reached' && event.limit === 'time';
}

/**
 * Puts each call before the first event that is later than its beginning. Events were printed in
 * the order they happened, and their times may be late: none is later than the one after it.
 */
export function inOrder(events: TraceEvent[], calls: ModelCall[]): TraceEvent[] {
  const left = [...calls].sort((one, other) => Date.parse(one.time) - Date.parse(other.time));
  const latest = events.map(({ time }) => Date.parse(time));
  for (let index = latest.length - 2; index >= 0; index -= 1) {
    latest[index] = Math.min(latest[index] ?? Infinity, latest[index + 1] ?? Infinity);
  }
  const merged: TraceEvent[] = [];
  for (const [index, event] of events.entries()) {
    while (left[0] && Date.parse(left[0].time) < (latest[index] ?? Infinity)) {
      merged.push(...left.splice(0, 1));
    }
    merged.push(event);
  }
  return [...merged, ...left];
}
