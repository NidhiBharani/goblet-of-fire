import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Database } from '../database/database.js';
import type {
  Experiment,
  ExperimentState,
  Prisma,
  RunEventType,
} from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { reasonOverLimit, ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import { cancelTrials } from './experiment-trials.js';
import { noSuchExperiment } from './no-such-experiment.js';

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
    await this.change(control, { from: ['running'], verb: 'paused' }, async (transaction, id) => {
      await transaction.experiment.update({ where: { id }, data: { state: 'paused' } });
      return { type: 'paused' };
    });
  }

  /** Goes on with the trials that have no result. */
  async resume(control: Control): Promise<void> {
    await this.change(control, { from: ['paused'], verb: 'resumed' }, async (transaction, id) => {
      await transaction.experiment.update({ where: { id }, data: { state: 'running' } });
      return { type: 'resumed' };
    });
  }

  /** Stops the experiment for good. Every trial that has no result yet is cancelled with it. */
  async cancel(control: Control): Promise<void> {
    const rule = { from: started, verb: 'cancelled' };
    await this.change(control, rule, async (transaction, id) => {
      await transaction.experiment.update({ where: { id }, data: { state: 'cancelled' } });
      await cancelTrials(transaction, id);
      return { type: 'cancelled' };
    });
  }

  /** Sets how many trials run at once, at most, from the next start on. */
  async changeConcurrentTrials(control: Control, concurrentTrials: number): Promise<void> {
    const rule = { from: started, verb: 'changed' };
    await this.change(control, rule, async (transaction, id, { concurrentTrials: before }) => {
      if (before === concurrentTrials) return undefined;
      const limits = await this.limits.read(transaction);
      const reason = reasonOverLimit(limits, 'concurrentTrials', concurrentTrials);
      if (reason !== undefined) throw new ConflictException(reason);
      await transaction.experiment.update({ where: { id }, data: { concurrentTrials } });
      return {
        type: 'concurrent_trials_changed',
        detail: `From ${String(before)} to ${String(concurrentTrials)}`,
      };
    });
  }

  /** Makes one change and its run event together. Changes to one experiment take turns. */
  private async change(
    { projectId, experimentId: id, accountId }: Control,
    { from, verb }: { from: ExperimentState[]; verb: string },
    apply: (
      transaction: Prisma.TransactionClient,
      id: string,
      experiment: Experiment,
    ) => Promise<{ type: RunEventType; detail?: string } | undefined>,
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
        const event = await apply(transaction, id, experiment);
        if (!event) return;
        await transaction.runEvent.create({
          data: { ...event, experimentId: id, byId: accountId },
        });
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
