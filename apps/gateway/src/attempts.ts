import { randomBytes } from 'node:crypto';
import { BlockList, isIPv6 } from 'node:net';
import { setTimeout } from 'node:timers/promises';
import type { ModelCall } from '@goblet/contracts';
import type { AttemptRecord, Terms, TaskStepLimits } from './attempts.schema.js';

type Ending = ModelCall['ending'];

/** What is known about a model call once it is over. */
export type CallResult = Pick<
  ModelCall,
  'ending' | 'real_model' | 'input_tokens' | 'cached_input_tokens' | 'output_tokens' | 'cost_usd'
>;

/** The result of a call that brought back no reply. */
export function noReply(ending: Ending): CallResult {
  return { ending, real_model: null, input_tokens: null, output_tokens: null, cost_usd: null };
}

const stops: Partial<Record<Ending, AttemptRecord['stopped_by_model']>> = {
  refused_by_model: 'model_refused',
  context_limit_passed: 'out_of_context',
};

/** One attempt of a trial: its token, its budgets, its marks and the record of its calls. */
export class Attempt {
  readonly token = randomBytes(32).toString('base64url');
  private readonly network = new BlockList();
  private readonly revocation = new AbortController();
  private readonly calls: ModelCall[] = [];
  private readonly open = new Set<OpenCall>();
  private readonly waits = new WaitClock();
  private steps = 0;
  private tokens = 0;
  private local?: {
    limits: TaskStepLimits;
    steps: number;
    tokens: number;
    started_at: number;
    waited_ms: number;
    over_budget: boolean;
  };
  private overBudget: AttemptRecord['over_budget'] = null;
  private providerFault: AttemptRecord['provider_fault'] = null;
  /** The latest call to begin, of those that ended after reaching for the model. */
  private last: { step: number; ending: Ending } | undefined;

  constructor(readonly terms: Terms) {
    const [address = '', prefix] = terms.network.split('/');
    this.network.addSubnet(address, Number(prefix), isIPv6(address) ? 'ipv6' : 'ipv4');
  }

  /** Aborts when the token is revoked. */
  get revoked(): AbortSignal {
    return this.revocation.signal;
  }

  isFrom(address: string): boolean {
    return this.network.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');
  }

  /** Retrying a delivery must never refresh a budget or move a boundary. */
  advance(limits: TaskStepLimits): boolean {
    const position = this.local?.limits.position ?? 0;
    if (position === limits.position) return true;
    if (
      position + 1 !== limits.position ||
      this.open.size ||
      this.overBudget ||
      this.revoked.aborted
    )
      return false;
    this.local = {
      limits,
      steps: this.steps,
      tokens: this.tokens,
      started_at: Date.now(),
      waited_ms: this.waits.read(),
      over_budget: false,
    };
    return true;
  }

  get effectiveBudgets() {
    return this.local?.over_budget
      ? {
          step_budget: this.local.limits.step_budget ?? this.terms.step_budget,
          token_budget: this.local.limits.token_budget ?? this.terms.token_budget,
        }
      : this.terms;
  }

  /** Begins a model call, or records that it is refused and names the budget it would pass. */
  beginCall(): OpenCall | { overBudget: 'steps' | 'tokens' } {
    const overBudget = this.budgetReached();
    const call = new OpenCall(this.terms.settings, this.waits, overBudget ? 0 : ++this.steps);
    if (overBudget) {
      this.overBudget ??= overBudget;
      this.calls.push(call.toRecord(noReply('refused_over_budget')));
      return { overBudget };
    }
    this.open.add(call);
    return call;
  }

  /**
   * Ends a call. Its tokens count from here on, so do this before the caller has the reply. `fault`
   * is why, if the call ended in a provider fault.
   */
  endCall(
    call: OpenCall,
    result: CallResult,
    fault: NonNullable<AttemptRecord['provider_fault']> = 'proxy_link_failed',
  ): void {
    this.open.delete(call);
    this.calls.push(call.toRecord(result));
    this.tokens += (result.input_tokens ?? 0) + (result.output_tokens ?? 0);
    if (this.tokens > this.terms.token_budget) this.overBudget ??= 'tokens';
    else if (
      this.local &&
      this.tokens - this.local.tokens > (this.local.limits.token_budget ?? Infinity)
    )
      this.localLimit('tokens');
    if (result.ending === 'provider_fault') this.providerFault ??= fault;
    if (!this.last || call.step > this.last.step) {
      this.last = { step: call.step, ending: result.ending };
    }
    call.over.resolve(undefined);
  }

  /** Makes the token useless and waits for the calls it still had open to end. */
  async revoke(): Promise<void> {
    this.revocation.abort();
    await Promise.all([...this.open].map(({ over }) => over.promise));
  }

  read(): AttemptRecord {
    const local = this.local;
    return {
      ...(local && {
        task_step: {
          position: local.limits.position,
          started_at: local.started_at,
          waited_ms: local.waited_ms,
          over_budget: local.over_budget,
        },
      }),
      ...(this.terms.replyId && { replyId: this.terms.replyId }),
      steps: this.steps,
      tokens: this.tokens,
      rate_limit_wait_ms: this.waits.read(),
      over_budget: this.overBudget,
      provider_fault: this.providerFault,
      stopped_by_model: (this.last && stops[this.last.ending]) ?? null,
      calls: this.calls,
    };
  }

  private localLimit(budget: 'steps' | 'tokens') {
    if (!this.overBudget && this.local) this.local.over_budget = true;
    this.overBudget ??= budget;
    return budget;
  }

  /** Any call uses at least one token, so a token budget that is used up has no room for one. */
  private budgetReached(): 'steps' | 'tokens' | undefined {
    if (this.steps >= this.terms.step_budget) return 'steps';
    if (this.tokens >= this.terms.token_budget) return 'tokens';
    if (this.local) {
      const { steps, tokens, limits } = this.local;
      if (this.steps - steps >= (limits.step_budget ?? Infinity)) return this.localLimit('steps');
      if (this.tokens - tokens >= (limits.token_budget ?? Infinity))
        return this.localLimit('tokens');
    }
    return undefined;
  }
}

/** A model call in progress. */
export class OpenCall {
  readonly over = Promise.withResolvers<undefined>();
  private readonly time = new Date();
  private readonly began = performance.now();
  private readonly waits = new WaitClock();
  private retries = 0;

  constructor(
    public settings: Terms['settings'],
    private readonly attemptWaits = new WaitClock(),
    readonly step = 1,
  ) {}

  /** Waits before the next try. */
  async waitToRetry(ms: number, signal: AbortSignal): Promise<void> {
    await setTimeout(ms, undefined, { signal });
    this.retries += 1;
  }

  /** The same, for a wait the attempt is not to blame for. */
  async waitOnRateLimit(ms: number, signal: AbortSignal): Promise<void> {
    const clocks = [this.waits, this.attemptWaits];
    for (const clock of clocks) clock.start();
    try {
      await this.waitToRetry(ms, signal);
    } finally {
      for (const clock of clocks) clock.stop();
    }
  }

  get rateLimitWaitMs(): number {
    return this.waits.read();
  }

  toRecord(result: CallResult): ModelCall {
    return {
      type: 'model_call',
      time: this.time.toISOString(),
      settings_sent: this.settings,
      duration_ms: Math.round(performance.now() - this.began),
      rate_limit_wait_ms: this.waits.read(),
      retries: this.retries,
      ...result,
    };
  }
}

/** Adds up the time in which at least one wait is going on. */
class WaitClock {
  private going = 0;
  private since = 0;
  private total = 0;

  start(): void {
    if (this.going === 0) this.since = performance.now();
    this.going += 1;
  }

  stop(): void {
    this.going -= 1;
    if (this.going === 0) this.total += performance.now() - this.since;
  }

  read(): number {
    const current = this.going > 0 ? performance.now() - this.since : 0;
    return Math.floor(this.total + current);
  }
}

/** Every attempt the gateway knows. They are kept in memory: a restart forgets them all. */
export class Attempts {
  private readonly byName = new Map<string, Attempt>();
  private readonly byToken = new Map<string, Attempt>();

  /** Returns the new attempt's token, or nothing when the attempt already had one. */
  issue(terms: Terms): string | undefined {
    if (this.byName.has(terms.attempt)) return undefined;
    const attempt = new Attempt(terms);
    this.byName.set(terms.attempt, attempt);
    this.byToken.set(attempt.token, attempt);
    return attempt.token;
  }

  /** The attempt a token admits, when the call comes from that attempt's own network. */
  admit(token: string, address: string): Attempt | undefined {
    const attempt = this.byToken.get(token);
    return attempt?.isFrom(address) ? attempt : undefined;
  }

  find(name: string): Attempt | undefined {
    return this.byName.get(name);
  }

  async revoke(attempt: Attempt): Promise<void> {
    this.byToken.delete(attempt.token);
    await attempt.revoke();
  }

  forget(name: string): void {
    this.byName.delete(name);
  }
}
