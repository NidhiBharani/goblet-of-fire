import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  parseTrialOutput,
  type TrialOutput,
  type TrialSpec,
  type TaskStepInput,
} from '@goblet/contracts';
import { toJson } from '../database/to-json.js';
import { Database } from '../database/database.js';
import type { NetworkUse } from '../trials/trial.schema.js';
import { leftOutSchema } from '../trials/failures.schema.js';
import { workspaceAfter } from '../trials/step-changes.js';
import { withoutFiles } from '../trials/retention.js';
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
  | 'task_step'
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
  id: string;
  trialId: string;
  image: string;
  reach: Reach;
  limits: AttemptLimits;
  spec: CommonSpec;
  steps: { input: TaskStepInput; stopOnFailure: boolean; seconds: number | null }[];
  thinkingParam: string;
  timeoutSeconds: number | null;
}

type StepDecision = (output: TrialOutput) => Promise<boolean>;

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
  async run(attempt: AttemptToRun, decide: StepDecision): Promise<Ended> {
    const trace = await AttemptTrace.open(this.database, attempt.id, () =>
      this.states.publishTrace(attempt.trialId),
    );
    try {
      if (!(await this.containers.find(attempt.id))) {
        if (!trace.isEmpty) throw new PlatformFault('The container is gone.');
        await this.start(attempt);
      }
      return await this.watch(attempt, trace, decide);
    } catch (error) {
      if (!(error instanceof PlatformFault)) throw error;
      this.logger.warn(`Attempt ${attempt.id}: ${error.message}`);
      const networkUse = await this.readNetworkUse(attempt).catch(() => null);
      const output = await this.saved(attempt.id);
      if (trace.position)
        await trace.skip(
          attempt.steps.map((s) => s.input),
          error.message,
        );
      return { ending: containerFault(error.message), output, networkUse };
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
    timeoutSeconds,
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
      timeout_seconds: timeoutSeconds,
      network,
      settings,
      step_budget,
      token_budget,
    });
    if (spec.task_step) await this.gateway.advance(id, spec.task_step);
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
  private async watch(
    attempt: AttemptToRun,
    trace: AttemptTrace,
    decide: StepDecision,
  ): Promise<Ended> {
    const { id } = attempt;
    const { diskBytes } = attempt.limits;
    let delivered = 0;
    let deliveredAt: number | undefined;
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
          if (trace.boundary && trace.boundary.position > delivered) break;
        } while (Date.now() < lookAgainAt && !printed.isOver());

        const record = await trace.storeSoFar(() => this.gateway.read(id));
        if (stopped !== 'by a cancel' && (await this.isCancelled(id))) {
          stopped = 'by a cancel';
          await this.containers.kill(id);
        }
        if (stopped) continue;
        const timeout = expired(
          attempt,
          trace,
          container.startedAt,
          Date.now(),
          record,
          deliveredAt,
        );
        if ((await this.containers.diskUse(container)) >= diskBytes) {
          stopped = 'at the disk limit';
          await this.containers.kill(id);
        } else if (timeout !== null) {
          stopped = 'at the time limit';
          await trace.storeTimeLimit(timeout, record.steps);
          // Not waited for: what the container prints as it ends is stored as it comes.
          this.containers.stop(id).catch((error: unknown) => {
            this.logger.warn(`Attempt ${id} was not stopped: ${String(error)}`);
            stopped = undefined;
          });
        } else if (trace.boundary && trace.boundary.position > delivered) {
          const { position, reason } = trace.boundary;
          delivered = position;
          if (reason === 'finished' && position < attempt.steps.length) {
            await this.advance(attempt, position, record, decide);
            deliveredAt = Date.now();
          }
        }
      }
    } finally {
      printed.stop();
    }
  }

  private async saved(id: string) {
    const { output } = await this.database.attempt.findUniqueOrThrow({
      where: { id },
      select: { output: true },
    });
    return output === null ? null : parseTrialOutput(output);
  }

  /** The runner waits with no harness alive. Store its evidence before releasing any input. */
  private async advance(
    attempt: AttemptToRun,
    position: number,
    record: AttemptRecord,
    decide: StepDecision,
  ) {
    const { id, steps } = attempt;
    const step = steps[position - 1];
    const next = steps[position];
    if (!step || !next) throw new PlatformFault('Unexpected TaskStep boundary.');
    const previous = await this.saved(id);
    let output = previous;
    if ((previous?.steps?.length ?? 0) < position) {
      const current = await this.containers.readOutput(id);
      if (!current || current.steps?.length !== 1 || current.steps[0]?.position !== position)
        throw new PlatformFault('Missing TaskStep evidence.');
      output = combine(previous, current, record.over_budget !== null);
      const saved = await this.database.attempt.updateMany({
        where: { id, state: 'running' },
        data: { output: toJson(output) },
      });
      if (!saved.count) return;
      await this.states.publishTrace(attempt.trialId);
    }
    if (!output || (output.steps?.length ?? 0) !== position)
      throw new PlatformFault('Incomplete TaskStep evidence.');
    if (await this.isCancelled(id)) return;
    // A previous worker can have advanced the gateway just before sending the decision.
    // The gateway and runner both recognise a redelivery by position.
    const admitted = record.task_step && record.task_step.position > position;
    if (admitted) {
      // Replay may be reading old lines while the next harness is already running.
      // Consuming the decision also removes the previous step's output.
      const pending = await this.containers.readOutput(id);
      if (pending?.steps?.[0]?.position !== position) return;
    }
    const proceed =
      admitted ||
      (!record.over_budget &&
        !record.provider_fault &&
        !record.stopped_by_model &&
        (!step.stopOnFailure || (await this.waitForGrade(id, decide(output)))));
    if (await this.isCancelled(id)) return;
    if (proceed && !admitted) await this.gateway.advance(id, next.input);
    await this.containers.decide(id, { position, following: proceed ? next.input : null });
  }

  /** Cancellation also applies while grading a step, even if the judge is unavailable. */
  private async waitForGrade(id: string, grade: Promise<boolean>) {
    for (;;) {
      const result = await Promise.race([grade, setTimeout(LOOK_EVERY_MS)]);
      if (result !== undefined) return result;
      if (await this.isCancelled(id)) return false;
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
    const fromRunner = await this.containers.readOutput(id);
    const current =
      fromRunner?.steps?.length === 1 && fromRunner.steps[0]?.position === trace.position
        ? fromRunner
        : null;
    const timeout = expired(attempt, trace, container.startedAt, container.endedAt, record);
    if (timeout !== null) await trace.storeTimeLimit(timeout, record.steps);
    const position = trace.position;
    const local = attempt.steps[position - 1];
    const limit = record.over_budget;
    if (limit) {
      const restricted = record.task_step?.over_budget;
      const value =
        limit === 'steps'
          ? (restricted && local?.input.step_budget) || spec.step_budget
          : (restricted && local?.input.token_budget) || spec.token_budget;
      await trace.noteLimit({
        type: 'limit_reached',
        time: new Date().toISOString(),
        value,
        limit,
        step: record.steps,
      });
    }
    const ending = decideEnding({
      requested: spec.settings,
      record,
      exitCode: container.exitCode,
      outOfMemory: container.outOfMemory,
      diskFull:
        stopped === 'at the disk limit' ||
        (await this.containers.diskUse(container)) >= limits.diskBytes,
      // Worked out again from the times, for an orchestrator that started again since.
      timeLimitPassed: stopped === 'at the time limit' || trace.timedOut,
      hasOutput: current !== null,
    });
    const previous = await this.saved(id);
    // The runner removes the last output before preparing the next workspace. A kill
    // during that reset leaves the previous trace position pointing at different files.
    const nextPosition = (previous?.steps?.length ?? 0) + 1;
    const left =
      position === nextPosition ? (current ?? (await this.readLeftBehind(id, spec, trace))) : null;
    const budget = ending.result === 'failed_out_of_budget';
    if (
      budget &&
      (record.task_step?.over_budget ||
        (trace.timedOut && local?.seconds && local.seconds < limits.timeLimitSeconds))
    ) {
      ending.reason =
        'TaskStep ' + String(position) + ' reached its ' + (limit ?? 'time') + ' limit.';
    }
    if (left && !left.steps?.length) {
      if (!local) throw new PlatformFault('Missing TaskStep input.');
      // A killed runner left no snapshot. Replay only the files it actually installed,
      // preserving conflicts and the last committed workspace unless the author reset it.
      const before =
        previous && !local.input.reset_workspace
          ? workspaceAfter(previous, spec.starting_files)
          : spec.starting_files;
      // A new runner reports the installed paths in input order. Older traces
      // omitted collisions entirely, so a shorter list can only match by name.
      const requested = local.input.files ?? [];
      const installed = trace.introducedFiles;
      const incoming =
        installed.length === requested.length
          ? requested.map((file, i) => ({ ...file, path: installed[i] ?? file.path }))
          : requested.filter(({ path }) => installed.includes(path));
      left.steps = [
        {
          final_answer: left.final_answer,
          changed_files: left.changed_files,
          removed_files: left.removed_files,
          position,
          prompt: trace.prompt ?? local.input.prompt,
          starting_files: [
            ...before.flatMap(({ path, content }) => (content === null ? [] : [{ path, content }])),
            ...incoming,
          ],
          omitted_starting_files: before.filter((file) => file.content === null),
          status: budget ? 'budget_reached' : 'interrupted',
        },
      ];
    }
    const output = left ? combine(previous, left, budget) : previous;
    const cancelled = stopped === 'by a cancel' || (await this.isCancelled(id));
    if (cancelled && output) {
      const { leftOut } = await this.database.trial.findUniqueOrThrow({
        where: { id: attempt.trialId },
        select: { leftOut: true },
      });
      const omitted = leftOutSchema.parse(leftOut).some((item) => item.what === 'changed_files');
      await this.database.attempt.update({
        where: { id },
        data: { output: toJson(omitted ? withoutFiles(output) : output) },
      });
    }
    if (position > 0 && position < attempt.steps.length) {
      const reason = cancelled
        ? 'The trial was cancelled.'
        : (ending.reason ??
          'Execution stopped after the assessment of TaskStep ' + String(position) + '.');
      await trace.skip(
        attempt.steps.map((s) => s.input),
        reason,
      );
    }
    return { ending, output, networkUse };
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

/** A committed step is immutable. Only the next boundary can extend the saved evidence. */
function combine(previous: TrialOutput | null, current: TrialOutput, budget: boolean): TrialOutput {
  const step = current.steps?.[0];
  const saved = previous?.steps ?? [];
  if (!step || step.position !== saved.length + 1)
    throw new PlatformFault('Unexpected TaskStep evidence.');
  return {
    ...current,
    steps: [...saved, budget ? { ...step, status: 'budget_reached' } : step],
  };
}

/** The gateway measures rate-limit waits cumulatively and records the reading at each boundary. */
function expired(
  attempt: AttemptToRun,
  trace: AttemptTrace,
  start: number,
  end: number,
  record: AttemptRecord,
  deliveredAt?: number,
) {
  const local = record.task_step;
  // Admission can precede delivery by a whole worker outage. Until the runner
  // reports its actual start, charge only time after sending the decision.
  const waiting = trace.boundary && local && local.position > trace.position;
  const resumed = waiting ? deliveredAt : undefined;
  const shared = attempt.limits.timeLimitSeconds;
  if (trace.activeMs(start, end, record.rate_limit_wait_ms, resumed) >= shared * 1000)
    return shared;
  if (!local || (waiting && resumed === undefined)) return null;
  const seconds = attempt.steps[local.position - 1]?.seconds;
  const until = trace.boundary?.position === local.position ? Date.parse(trace.boundary.time) : end;
  const began = local.position === 1 ? start : (resumed ?? trace.stepStartedAt ?? local.started_at);
  const active = until - began - (record.rate_limit_wait_ms - local.waited_ms);
  return seconds && active >= seconds * 1000 ? seconds : null;
}
