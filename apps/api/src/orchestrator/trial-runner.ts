import { admitSpend } from '../experiments/project-budget.js';
import { unavailableForTrial, unavailableRun } from '../configs/resolve-config.js';
import { pauseExperiment } from '../experiments/run-state.js';
import { Inspection } from './inspection.js';
import { parseTrialOutput } from '@goblet/contracts';
import { harnessInput } from './harness-input.js';
import { readContent } from '../tasks/versions.js';
import { taskTerms } from '../tasks/task-limits.js';
import { familySchema, pairSchema } from '../capabilities/capabilities.schema.js';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { configSettingsSchema, harnessSettingsSchema } from '../configs/config.schema.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { opens } from '../experiment-limits/tidy-address.js';
import { Prisma } from '../generated/prisma/client.js';
import { SETTINGS, type Settings } from '../settings.js';
import { awaitsGrading } from '../trials/awaits-grading.js';
import { waitingForOracle } from '../trials/unfinished.js';
import { AwaitingOracle } from '../judge/oracle-marks.js';
import { TrialStates } from '../trials/trial-states.js';
import { trialTermsSchema, type TrialTerms } from '../trials/trial.schema.js';
import { mayStart, mayTryAgain } from '../experiments/may-run.js';
import { ORCHESTRATOR_SETTINGS, type OrchestratorSettings } from './orchestrator-settings.js';
import { noteAttempt } from './proxy-outage.js';
import { limitsUnder } from './attempt-limits.js';
import { unfinishedChat } from './chat-worker.js';
import { AttemptRunner, type AttemptToRun, type Ended } from './attempt-runner.js';
import type { Reach } from './egress-proxy.js';
import { TrialContainers } from './trial-containers.js';
import { TrialGrader } from './trial-grader.js';

const withVersions = {
  run: { select: { experimentId: true } },
  configVersion: { include: { harnessBuild: true, modelEntry: true } },
  modelEntryVersion: { select: { capabilities: true } },
  pairEntry: { select: { entry: true } },
  taskVersion: { include: { task: { select: { measures: true } } } },
  attempts: { orderBy: { number: 'asc' } },
} satisfies Prisma.TrialInclude;
type TrialToRun = Prisma.TrialGetPayload<{ include: typeof withVersions }>;

/** Takes a trial from the queue to its end, however many attempts that needs. */
@Injectable()
export class TrialRunner {
  private readonly logger = new Logger(TrialRunner.name);
  private readonly going = new Map<string, Promise<void>>();

  constructor(
    @Inject(Inspection) private readonly inspection: Inspection,
    @Inject(Database) private readonly database: Database,
    @Inject(TrialStates) private readonly states: TrialStates,
    @Inject(AttemptRunner) private readonly attempts: AttemptRunner,
    @Inject(TrialGrader) private readonly grader: TrialGrader,
    @Inject(TrialContainers) private readonly containers: TrialContainers,
    @Inject(ORCHESTRATOR_SETTINGS) private readonly orchestrator: OrchestratorSettings,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  /**
   * Runs a trial until it is over. It goes on from what the database and Docker hold, so it can be
   * called again for a trial that was left at any point, and does nothing for one that is over. A
   * trial that may not go on, as its experiment is paused, stays `queued`.
   *
   * It throws when the database fails. A trial that has run is then only graded by the next call,
   * never run again.
   */
  async run(trialId: string): Promise<void> {
    // The queue gives a trial out again when it has not heard of it for a while.
    const going = this.going.get(trialId) ?? this.runToEnd(trialId);
    this.going.set(trialId, going);
    try {
      await going;
    } finally {
      this.going.delete(trialId);
    }
  }

  /** Removes what attempts that are over, or never existed, have left on this machine. */
  async removeLeftovers(): Promise<void> {
    try {
      const left = await this.containers.attemptsLeft();
      const inUse = await this.database.attempt.findMany({
        where: {
          id: { in: left },
          // A trial that is going on removes its own.
          OR: [{ state: 'running' }, { trialId: { in: [...this.going.keys()] } }],
        },
        select: { id: true },
      });
      const chats = await this.database.chat.findMany({
        where: { id: { in: left }, ...unfinishedChat },
        select: { id: true },
      });
      const keep = new Set([...inUse, ...chats].map(({ id }) => id));
      for (const id of left.filter((id) => !keep.has(id))) await this.cleanUp(id);
    } catch (error) {
      this.logger.warn(`Cannot look for what earlier trials left: ${String(error)}`);
    }
  }

  private async runToEnd(trialId: string): Promise<void> {
    await this.removeLeftovers();
    await this.states.move(trialId, 'planned', 'queued');
    for (let may = mayStart; ; may = mayTryAgain) {
      const trial = await this.database.trial.findUnique({
        // A stale queue delivery after a restart must not repeat checks while marks are pending.
        where: { id: trialId, NOT: waitingForOracle },
        include: withVersions,
      });
      if (!trial) return;
      if (trial.state === 'cancelled') return;
      const terms = this.termsOf(trial);
      const last = trial.attempts.at(-1);
      if (last && awaitsGrading(last)) {
        const content = readContent(trial.taskVersion);
        if (
          [content, ...content.steps].some((part) =>
            part.checks.some((c) => c.type === 'unit_tests'),
          )
        )
          await this.containers.remove(last.id);
        try {
          await this.grader.grade(last, trial.taskVersion, terms);
        } catch (error) {
          // The assessment and the attempt are durable. Complete only the queue job, so another
          // trial can run until the dispatcher sees the submitted marks.
          if (!(error instanceof AwaitingOracle)) throw error;
        }
        return;
      }
      if (trial.state !== 'queued' && trial.state !== 'running') return;
      const attempt = await this.currentAttempt(trial, terms, may);
      if (!attempt) return;
      const ended = await this.attempts.run(
        await describeAttempt(this.database, trial, terms, attempt.id),
        (output) =>
          this.grader.stepDecision(attempt.id, trial.id, trial.taskVersion, terms, output),
      );
      await this.save(trial, terms, attempt, ended);
      await this.cleanUp(attempt.id);
    }
  }

  /** A trial made before terms were kept has none, and runs under the platform defaults. */
  private termsOf({ terms, taskVersion }: TrialToRun): TrialTerms {
    return taskTerms(
      trialTermsSchema.nullable().parse(terms) ?? this.settings.defaultTrialTerms,
      taskVersion.limits,
    );
  }

  /** The attempt that was left running, or else a new one. Nothing when it may not begin. */
  private async currentAttempt(
    trial: TrialToRun,
    terms: TrialTerms,
    may: typeof mayStart,
  ): Promise<{ id: string; number: number } | undefined> {
    const last = trial.attempts.at(-1);
    if (last?.state === 'running') return last;
    return this.states.moveWith(
      trial.id,
      'running',
      async (transaction) => {
        await transaction.trial.update({
          where: { id: trial.id },
          data: reachOf(trial, terms),
        });
        if (last && trial.run) {
          const { reason } = last;
          await transaction.runEvent.create({
            data: { ...trial.run, trialId: trial.id, type: 'retried', reason },
          });
        }
        return transaction.attempt.create({
          data: { trialId: trial.id, number: (last?.number ?? 0) + 1 },
        });
      },
      async (transaction) => {
        if (trial.run && !(await may(transaction, trial.run.experimentId))) return false;
        // A pilot may have waited across a budget or availability change. BullMQ retries later.
        if (!trial.run && !last) await admitSpend(transaction, trial.projectId);
        const reason = await unavailableForTrial(transaction, trial.projectId, trial.configVersion);
        if (!reason) return true;
        if (!trial.run) throw new Error(reason);
        await pauseExperiment(transaction, trial.run.experimentId, {
          reason: 'config_unavailable',
          detail: unavailableRun(reason),
        });
        return false;
      },
    );
  }

  /**
   * Saves how an attempt ended, and with it whether the trial is over or waits for another. The
   * attempt of a cancelled trial has no ending.
   */
  private async save(
    { id: trialId, taskVersionId, run }: TrialToRun,
    { platformFaultRetries }: TrialTerms,
    { id, number }: { id: string; number: number },
    { ending, output, networkUse }: Ended,
  ): Promise<void> {
    const { state, result, reason } = ending;
    const notScored = result?.startsWith('not_scored_') ?? false;
    // A setting that did not arrive would not arrive the next time either.
    const retryable = notScored && result !== 'not_scored_settings_mismatch';
    const next = retryable && number <= platformFaultRetries ? 'queued' : state;
    const inspect =
      result && next !== 'queued' && result !== 'failed_out_of_budget'
        ? await this.inspection.prepare(trialId, result, null, output)
        : null;
    await this.states.moveWith(
      trialId,
      next,
      async (transaction) => {
        await transaction.attempt.update({
          where: { id },
          data: {
            state,
            endedAt: new Date(),
            ending: result,
            reason,
            output: output ? toJson(output) : Prisma.DbNull,
            networkUse: networkUse ? toJson(networkUse) : Prisma.DbNull,
          },
        });
        if (result && next !== 'queued' && result !== 'failed_out_of_budget')
          await transaction.trialScore.create({
            data: { trialId, number: 1, taskVersionId, ending: result, reason },
          });
        if (inspect) await inspect(transaction);
        if (run && notScored && next !== 'queued') {
          await transaction.runEvent.create({
            data: { ...run, trialId, type: 'not_scored', reason },
          });
        }
      },
      async (transaction) =>
        !run ||
        noteAttempt(
          transaction,
          run.experimentId,
          result,
          this.orchestrator.proxyFaultsBeforePause,
        ),
    );
  }

  /** What stays behind when this fails is removed before the next trial starts. */
  private async cleanUp(attemptId: string): Promise<void> {
    try {
      await this.attempts.cleanUp(attemptId);
    } catch (error) {
      this.logger.warn(`Attempt ${attemptId} is not removed yet: ${String(error)}`);
    }
  }
}

/** What the task version asks for. In an experiment, only as far as its outside addresses go. */
function reachOf({ taskVersion }: TrialToRun, { addresses }: TrialTerms): Reach {
  const { networkPolicy, allowedDomains } = taskVersion;
  return {
    networkPolicy,
    allowedDomains: addresses
      ? allowedDomains.filter((domain) => opens({ addresses }, domain))
      : allowedDomains,
  };
}

async function describeAttempt(
  database: Database,
  trial: TrialToRun,
  terms: TrialTerms,
  id: string,
): Promise<AttemptToRun> {
  const { configVersion, taskVersion } = trial;
  const content = readContent(taskVersion);
  const steps = content.steps.map(
    ({ prompt, session, resetWorkspace, files, limits, stopOnFailure }, i) => {
      return {
        input: {
          position: i + 1,
          prompt,
          session,
          files,
          await_decision: i + 1 < content.steps.length,
          reset_workspace:
            resetWorkspace ||
            (taskVersion.task.measures === 'memory' &&
              i > 0 &&
              session !== content.steps[i - 1]?.session),
          step_budget: limits.steps,
          token_budget: limits.tokens,
        },
        stopOnFailure,
        seconds: limits.minutes === null ? null : limits.minutes * 60,
      };
    },
  );
  const first = steps[0];
  if (!first) throw new Error('Missing first TaskStep');
  const settings = configSettingsSchema.parse(configVersion.settings);
  if (terms.memoryPilot) settings.memoryMode = 'off';
  const input = await harnessInput(
    database,
    settings,
    harnessSettingsSchema.nullable().parse(configVersion.harnessSettings),
    trial.profileVersionId,
  );
  // Only a previous result in this run can contribute. A fault being retried has
  // neither a grade nor a completed attempt and leaves this snapshot untouched.
  const previous =
    settings.memoryMode === 'shared' && trial.runId && trial.place !== null
      ? await database.attempt.findFirst({
          where: {
            trial: { runId: trial.runId, place: { lt: trial.place } },
            state: { in: ['graded', 'completed'] },
            ending: { not: null },
            output: { not: Prisma.DbNull },
          },
          orderBy: { trial: { place: 'desc' } },
          select: { output: true },
        })
      : null;
  const carried = previous && parseTrialOutput(previous.output).memory_files;
  const family =
    trial.modelEntryVersion && familySchema.parse(trial.modelEntryVersion.capabilities);
  const pair = trial.pairEntry && pairSchema.parse(trial.pairEntry.entry);
  return {
    id,
    trialId: trial.id,
    image: configVersion.harnessBuild.image,
    timeoutSeconds: settings.timeoutSeconds ?? null,
    thinkingParam:
      pair?.settings.thinking_effort?.param ??
      family?.settings.thinking_effort?.param ??
      'reasoning_effort',
    reach: reachOf(trial, terms),
    limits: limitsUnder(terms),
    steps,
    spec: {
      question: first.input.prompt,
      task_step: first.input,
      ...input,
      memory: { ...input.memory, files: carried ?? input.memory.files },
      starting_files: content.startingFiles,
      settings: {
        model: configVersion.modelEntry.name,
        temperature: settings.temperature,
        thinking_effort: settings.thinkingEffort,
        max_output_tokens: settings.maxOutputTokens,
      },
      step_budget: Math.min(
        terms.stepBudget ?? settings.stepBudget,
        content.limits.steps ?? Infinity,
      ),
      token_budget: terms.tokenBudget ?? settings.tokenBudget,
    },
  };
}
