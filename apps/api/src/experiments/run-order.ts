import { createHash } from 'node:crypto';
import type { Plan } from './plan.js';

/** A trial of a plan. The config and the task are places in the plan's lists, the baseline first. */
export interface PlannedTrial {
  config: number;
  task: number;
  /** Counts the trials of one config on one task, from 1. */
  index: number;
}

/**
 * Every trial of a plan in the order they start. It goes in rounds: each holds one trial of every
 * config, for the same task and trial number, so that a bad hour at the provider meets all configs
 * alike. The seed decides the order of the rounds and the order within each. The same plan and seed
 * always give the same order.
 */
export function orderTrials({ compared, tasks, trialsPerTask }: Plan, seed: number) {
  const configs = [...Array(1 + compared.length).keys()];
  const rounds = tasks.flatMap(({ main }, task) =>
    Array.from({ length: main ? trialsPerTask.main : trialsPerTask.other }, (_, before) => ({
      task,
      index: before + 1,
    })),
  );
  return shuffled(rounds, ({ task, index }) => [seed, task, index]).flatMap(({ task, index }) =>
    shuffled(configs, (config) => [seed, task, index, config]).map((config): PlannedTrial => ({
      config,
      task,
      index,
    })),
  );
}

/** Sorts by a hash of each one's key. The keys differ, so the order is as good as random. */
function shuffled<T>(all: T[], keyOf: (one: T) => number[]): T[] {
  return all
    .map((one) => ({
      one,
      rank: createHash('sha256').update(keyOf(one).join()).digest('hex'),
    }))
    .sort((a, b) => (a.rank < b.rank ? -1 : 1))
    .map(({ one }) => one);
}
