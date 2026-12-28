import { admitSpend, checkCap } from './project-budget.js';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { unavailableForTrial } from '../configs/resolve-config.js';
import { waiting } from '../trials/unfinished.js';
import { Database } from '../database/database.js';
import type { Experiment, ExperimentState, Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import { reasonOverLimit } from '../experiment-limits/over-limit.js';
import { cancelTrials } from './experiment-trials.js';
import { noSuchExperiment } from './no-such-experiment.js';
import { spendingCapSchema, type SpendingCap } from './plan.js';
import { readSpend } from './spend.js';
import { pauseExperiment, resumeExperiment } from './run-state.js';

/** An experiment can have many trials to cancel. */
const CHANGE_LIMIT_MS = 60_000;

/** Whose experiment is changed, which, and by whom. */
export interface Control {
  projectId: string;
  experimentId: string;
  accountId: string;
}

/**
 * What a person can do to an experiment that has started. Each change is a run event, and throws the
 * reason when the state of the experiment does not allow it. The orchestrator follows what is saved
 * here: nothing tells it.
 */
@Injectable()
export class ExperimentControls {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ExperimentLimitsStore) private readonly limits: ExperimentLimitsStore,
  ) {}

  /** Starts no new trial. The trials that are going end with their results. */
  async pause(control: Control): Promise<void> {
    const { accountId: byId } = control;
    await this.change(control, { from: ['running'], verb: 'paused' }, async (transaction, id) => {
      await pauseExperiment(transaction, id, { reason: 'by_hand', byId });
    });
  }

  /** Goes on with the trials that have no result. */
  async resume(control: Control): Promise<void> {
    const { accountId: byId } = control;
    await this.change(
      control,
      { from: ['paused'], verb: 'resumed' },
      async (transaction, id, experiment) => {
        if (experiment.pauseReason === 'spending_cap') {
          throw new ConflictException('Raise the spending cap to resume this experiment.');
        }
        await admitSpend(transaction, control.projectId);
        const remaining = await transaction.run.findMany({
          where: { experimentId: id, trials: { some: waiting } },
          select: { configVersion: true },
        });
        for (const { configVersion } of remaining) {
          const reason = await unavailableForTrial(transaction, control.projectId, configVersion);
          if (reason)
            throw new ConflictException(
              reason +
                ' Restore the pinned version to resume or choose another version in a new experiment.',
            );
        }
        await resumeExperiment(transaction, id, { byId });
      },
    );
  }

  /** Stops the experiment for good. Every trial that has no result yet is cancelled with it. */
  async cancel(control: Control): Promise<void> {
    const { accountId: byId } = control;
    const rule = { from: started, verb: 'cancelled' };
    await this.change(control, rule, async (transaction, id) => {
      await transaction.experiment.update({
        where: { id },
        data: { state: 'cancelled', pauseReason: null },
      });
      await cancelTrials(transaction, id);
      await transaction.runEvent.create({ data: { experimentId: id, type: 'cancelled', byId } });
    });
  }

  async raiseCap(control: Control, to: SpendingCap): Promise<void> {
    const { accountId: byId } = control;
    await this.change(
      control,
      { from: started, verb: 'changed' },
      async (transaction, id, experiment) => {
        const from = spendingCapSchema.nullable().parse(experiment.spendingCap);
        if (from && (from.unit !== to.unit || from.amount >= to.amount)) {
          throw new ConflictException('Raise the spending cap in the same unit.');
        }
        const spend = await readSpend(transaction, id);
        await checkCap(transaction, control.projectId, to, spend.dollars);
        if (spend.reaches(to)) throw new ConflictException('Set a cap above the spend so far.');
        await transaction.experiment.update({ where: { id }, data: { spendingCap: to } });
        await transaction.runEvent.create({
          data: { experimentId: id, type: 'spending_cap_changed', byId, change: { from, to } },
        });
        if (experiment.pauseReason === 'spending_cap') {
          await admitSpend(transaction, control.projectId);
          await resumeExperiment(transaction, id, { ifPausedFor: 'spending_cap', byId });
        }
      },
    );
  }

  /** Sets how many trials run at once, at most, from the next start on. */
  async changeConcurrentTrials(control: Control, concurrentTrials: number): Promise<void> {
    const { accountId: byId } = control;
    const rule = { from: started, verb: 'changed' };
    await this.change(control, rule, async (transaction, id, { concurrentTrials: from }) => {
      if (from === concurrentTrials) return;
      const limits = await this.limits.read(transaction);
      const reason = reasonOverLimit(limits, 'concurrentTrials', concurrentTrials);
      if (reason !== undefined) throw new ConflictException(`${reason}.`);
      await transaction.experiment.update({ where: { id }, data: { concurrentTrials } });
      const change = { from, to: concurrentTrials };
      await transaction.runEvent.create({
        data: { experimentId: id, type: 'concurrent_trials_changed', byId, change },
      });
    });
  }

  /** Makes one change, with its run event. Changes to one experiment take turns. */
  private async change(
    { projectId, experimentId: id }: Control,
    { from, verb }: { from: ExperimentState[]; verb: string },
    apply: (
      transaction: Prisma.TransactionClient,
      id: string,
      experiment: Experiment,
    ) => Promise<void>,
  ): Promise<void> {
    if (!isId(id)) throw noSuchExperiment();
    await this.database.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`
        SELECT 1 FROM "Experiment" WHERE "id" = ${id}::uuid FOR UPDATE`;
        const experiment = await transaction.experiment.findUnique({ where: { id, projectId } });
        if (!experiment) throw noSuchExperiment();
        if (!from.includes(experiment.state)) {
          throw new ConflictException(reasonNot(experiment.state, verb));
        }
        await apply(transaction, id, experiment);
      },
      { timeout: CHANGE_LIMIT_MS },
    );
  }
}

/** The states of an experiment that is neither a draft nor over. */
const started: ExperimentState[] = ['running', 'paused'];

const inWords: Record<ExperimentState, string> = {
  draft: 'has not started',
  running: 'is running',
  paused: 'is paused',
  completed: 'is completed',
  cancelled: 'was cancelled',
};

function reasonNot(state: ExperimentState, verb: string): string {
  return `The experiment ${inWords[state]}, so it cannot be ${verb}.`;
}
