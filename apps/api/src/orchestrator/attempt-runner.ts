import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { TrialOutput, TrialSpec } from '@goblet/contracts';
import { Database } from '../database/database.js';
import type { NetworkUse } from '../trials/trial.schema.js';
import { TrialStates } from '../trials/trial-states.js';
import type { AttemptLimits } from './attempt-limits.js';
import { AttemptTrace } from './attempt-trace.js';
import { EgressProxy, type Reach } from './egress-proxy.js';
import { containerFault, decideEnding, type Ending } from './ending.js';
import { PlatformFault } from './internal-call.js';
import { ModelGateway, type AttemptRecord } from './model-gateway.js';
import { GATEWAY_ADDRESS, TrialContainers, type ContainerState } from './trial-containers.js';

/** The part of the trial spec that is the same for every attempt of a trial. */
export type CommonSpec = Pick<
  TrialSpec,
  | 'question'
  | 'later_sessions'
  | 'instructions'
  | 'memory'
  | 'skills'
  | 'tools'
  | 'starting_files'
  | 'settings'
  | 'step_budget'
  | 'token_budget'
>;

export interface AttemptToRun {
  purpose?: 'agent' | 'pilot';
  id: string;
  trialId: string;
  image: string;
  reach: Reach;
  limits: AttemptLimits;
  spec: CommonSpec;
  thinkingParam: string;
}

export interface Ended {
  ending: Ending;
  output: TrialOutput | null;
  /** Null when the attempt had no way out, or nobody can say any more. */
  networkUse: NetworkUse | null;
}

/** How often a container is looked at while it prints nothing. */
const LOOK_EVERY_MS = 1_000;

/** Runs one attempt of a trial in a container of its own. */
@Injectable()
export class AttemptRunner {
  private readonly logger = new Logger(AttemptRunner.name);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(TrialStates) private readonly states: TrialStates,
    @Inject(TrialContainers) private readonly containers: TrialContainers,
    @Inject(ModelGateway) private readonly gateway: ModelGateway,
    @Inject(EgressProxy) private readonly egress: EgressProxy,
  ) {}

  /**
   * Runs the attempt to its end and stores its trace. An attempt whose container was started
   * already, before the orchestrator started again, is taken up where it is. Nothing is removed
   * here: save what this returns, and then call `cleanUp`.
   *
   * An attempt that is cancelled is killed, and what it did until then is stored.
   *
   * It throws only when the database fails. Calling it again then goes on from there.
   */
  async run(attempt: AttemptToRun): Promise<Ended> {
    const trace = await AttemptTrace.open(
      this.database,
      attempt.id,
      () => this.states.publishTrace(attempt.trialId),
      attempt.purpose,
    );
    try {
      if (!(await this.containers.find(attempt.id))) {
        if (!trace.isEmpty) throw new PlatformFault('The container is gone.');
        await this.start(attempt);
      }
      return await this.watch(attempt, trace);
    } catch (error) {
      if (!(error instanceof PlatformFault)) throw error;
      this.logger.warn(`Attempt ${attempt.id}: ${error.message}`);
      const networkUse = await this.readNetworkUse(attempt).catch(() => null);
      return { ending: containerFault(error.message), output: null, networkUse };
    }
  }

  /** Removes the attempt's container, its rule, its token and its network. It can be repeated. */
  async cleanUp(attemptId: string): Promise<void> {
    await this.containers.remove(attemptId);
    if (await this.containers.hasEgress(attemptId)) await this.egress.removeRule(attemptId);
    await this.gateway.forget(attemptId);
    await this.containers.removeNetwork(attemptId);
  }

  private async start({
    id,
    image,
    reach,
    limits,
    spec,
    thinkingParam,
  }: AttemptToRun): Promise<void> {
    const egress = goesOut(reach);
    // An orchestrator that stopped half way through this may have left some of it.
    await this.cleanUp(id);
    const network = await this.containers.createNetwork(id, { egress });
    if (egress) await this.egress.setRule(id, network, reach);
    const { settings, step_budget, token_budget } = spec;
    const trialToken = await this.gateway.issue({
      attempt: id,
      thinking_param: thinkingParam,
      network,
      settings,
      step_budget,
      token_budget,
    });
    const wholeSpec = {
      ...spec,
      time_limit_seconds: limits.timeLimitSeconds,
      gateway_address: GATEWAY_ADDRESS,
      trial_token: trialToken,
    };
    await this.containers.start(id, image, wholeSpec, limits, { egress });
  }

  /**
   * Stores the trace as it comes and keeps the limits, until the container has ended. A cancel ends
   * it.
   */
  private async watch(attempt: AttemptToRun, trace: AttemptTrace): Promise<Ended> {
    const { id } = attempt;
    const { timeLimitSeconds, diskBytes } = attempt.limits;
    let stopped: 'at the time limit' | 'at the disk limit' | 'by a cancel' | undefined;
    let printed = this.follow(id, trace);
    try {
      for (;;) {
        const container = await this.containers.find(id);
        if (!container) throw new PlatformFault('The container is gone.');
        if (!container.running) {
          // `finish` reads every line again. Two readers would each add the same events.
          printed.stop();
          return await this.finish(attempt, trace, container, stopped);
        }
        if (printed.isOver()) {
          printed.stop();
          printed = this.follow(id, trace);
        }

        const lookAgainAt = Date.now() + LOOK_EVERY_MS;
        do {
          await printed.next(lookAgainAt - Date.now());
          if (trace.hasWaiting) await trace.storeSoFar(() => this.gateway.read(id));
        } while (Date.now() < lookAgainAt && !printed.isOver());

        const record = await trace.storeSoFar(() => this.gateway.read(id));
        if (stopped !== 'by a cancel' && (await this.isCancelled(id))) {
          stopped = 'by a cancel';
          await this.containers.kill(id);
        }
        if (stopped) continue;
        if ((await this.containers.diskUse(container)) >= diskBytes) {
          stopped = 'at the disk limit';
          await this.containers.kill(id);
        } else if (activeSeconds(container, record) >= timeLimitSeconds) {
          stopped = 'at the time limit';
          await trace.storeTimeLimit(timeLimitSeconds, record.steps);
          // Not waited for: what the container prints as it ends is stored as it comes.
          this.containers.stop(id).catch((error: unknown) => {
            this.logger.warn(`Attempt ${id} was not stopped: ${String(error)}`);
            stopped = undefined;
          });
        }
      }
    } finally {
      printed.stop();
    }
  }

  private async isCancelled(id: string): Promise<boolean> {
    const attempt = await this.database.attempt.findUnique({
      where: { id },
      select: { state: true },
    });
    return attempt?.state === 'cancelled';
  }

  private async finish(
    attempt: AttemptToRun,
    trace: AttemptTrace,
    seen: ContainerState,
    stopped: string | undefined,
  ): Promise<Ended> {
    const { id, limits, spec } = attempt;
    const record = await this.gateway.revoke(id);
    trace.startOver();
    for await (const line of this.containers.readLines(id)) trace.add(line);
    await trace.storeRest(record.calls);

    const container = (await this.containers.find(id)) ?? seen;
    const networkUse = await this.readNetworkUse(attempt);
    const output = await this.containers.readOutput(id);
    const ending = decideEnding({
      requested: spec.settings,
      record,
      exitCode: container.exitCode,
      outOfMemory: container.outOfMemory,
      diskFull:
        stopped === 'at the disk limit' ||
        (await this.containers.diskUse(container)) >= limits.diskBytes,
      // Worked out again from the times, for an orchestrator that started again since.
      timeLimitPassed:
        stopped === 'at the time limit' ||
        activeSeconds(container, record) >= limits.timeLimitSeconds,
      hasOutput: output !== null,
    });
    return {
      ending,
      output: output ?? (await this.readLeftBehind(id, spec, trace)),
      networkUse,
    };
  }

  private async readNetworkUse({ id, reach }: AttemptToRun): Promise<NetworkUse | null> {
    return goesOut(reach) ? this.egress.readUse(id) : null;
  }

  /** Makes the output of a runner that was killed before it could save one. */
  private async readLeftBehind(
    id: string,
    { starting_files }: CommonSpec,
    { finalAnswer }: AttemptTrace,
  ): Promise<TrialOutput | null> {
    const files = await this.containers.readChanges(id, starting_files);
    return files && { final_answer: finalAnswer, ...files };
  }

  /** Reads the container's lines into the trace, from the first, in the background. */
  private follow(id: string, trace: AttemptTrace) {
    const end = new AbortController();
    let over = false;
    let wake = Promise.withResolvers<undefined>();
    trace.startOver();
    void (async () => {
      try {
        for await (const line of this.containers.readLines(id, end.signal)) {
          if (end.signal.aborted) return;
          trace.add(line);
          wake.resolve(undefined);
        }
      } catch (error) {
        // The connection ended before the container did. The next look at it starts another.
        if (!end.signal.aborted) this.logger.warn(`Attempt ${id}: ${String(error)}`);
      } finally {
        over = true;
        wake.resolve(undefined);
      }
    })();
    return {
      isOver: () => over,
      /** Waits for a line, the end, or this long. */
      next: async (ms: number) => {
        await Promise.race([wake.promise, setTimeout(Math.max(ms, 0))]);
        if (!over) wake = Promise.withResolvers();
      },
      stop: () => {
        end.abort();
      },
    };
  }
}

function goesOut({ networkPolicy }: Reach): boolean {
  return networkPolicy !== 'no_internet';
}

/** The time the attempt has had, without what it spent waiting on a rate limit. */
function activeSeconds({ startedAt, endedAt }: ContainerState, record: AttemptRecord): number {
  return (endedAt - startedAt - record.rate_limit_wait_ms) / 1000;
}
