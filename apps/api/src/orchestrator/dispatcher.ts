import { Inject, Injectable, Logger } from '@nestjs/common';
import { Database } from '../database/database.js';
import { TrialQueue } from '../trials/trial-queue.js';
import { TrialStates } from '../trials/trial-states.js';
import { handedOver, unfinished } from '../trials/unfinished.js';
import { ORCHESTRATOR_SETTINGS, type OrchestratorSettings } from './orchestrator-settings.js';

/** How long an experiment that has just started waits for its first trials, at most. */
const LOOK_EVERY_MS = 1_000;

/**
 * Decides which trial of the running experiments starts next, and hands it to the queue only when
 * there is a place for it. What waits, what is going and what has a result it reads from the
 * database each time (ADR-0014), so it remembers nothing and an orchestrator that dies loses
 * nothing. It also completes an experiment once each of its trials has a result.
 */
@Injectable()
export class Dispatcher {
  private readonly logger = new Logger(Dispatcher.name);
  private looking = false;
  private lookAgain = false;
  /** The trials that have just left the queue. */
  private readonly left = new Set<string>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(TrialQueue) private readonly queue: TrialQueue,
    @Inject(TrialStates) private readonly states: TrialStates,
    @Inject(ORCHESTRATOR_SETTINGS) private readonly orchestrator: OrchestratorSettings,
  ) {}

  /** Looks now and from then on, for as long as the orchestrator runs. */
  start(): void {
    setInterval(() => void this.look(), LOOK_EVERY_MS);
    void this.look();
  }

  /**
   * To call when a trial has left the queue, so that its place does not stay empty until the next
   * look. It is over, unless its experiment was paused before it started: then it waits again.
   */
  async freePlace(trialId: string): Promise<void> {
    this.left.add(trialId);
    await this.look();
  }

  /** Fills the places there are. It never throws: what fails is tried again at the next look. */
  private async look(): Promise<void> {
    this.lookAgain = true;
    // Two at once would each give the same places away.
    if (this.looking) return;
    this.looking = true;
    try {
      while (this.lookAgain) {
        this.lookAgain = false;
        await this.takeBack();
        await this.completeExperiments();
        await this.fillPlaces();
      }
    } catch (error) {
      this.logger.warn(`Cannot start waiting trials, and tries again soon: ${String(error)}`);
    } finally {
      this.looking = false;
    }
  }

  /** Only now, as the queue takes a trial that is still on it for the same one, and passes it over. */
  private async takeBack(): Promise<void> {
    for (const id of this.left) {
      await this.states.move(id, 'queued', 'planned');
      this.left.delete(id);
    }
  }

  private async completeExperiments(): Promise<void> {
    await this.database.experiment.updateMany({
      where: { state: 'running', runs: { none: { trials: { some: unfinished } } } },
      data: { state: 'completed' },
    });
  }

  private async fillPlaces(): Promise<void> {
    const running = await this.database.experiment.findMany({
      where: { state: 'running' },
      select: { id: true, concurrentTrials: true },
      orderBy: [{ lockedAt: 'asc' }, { id: 'asc' }],
    });
    if (running.length === 0) return;
    // A trial started from a task's page takes a place too.
    const taken = await this.database.trial.count({ where: handedOver });
    let free = this.orchestrator.concurrentTrials - taken;
    for (const { id: experimentId, concurrentTrials } of running) {
      if (free <= 0) return;
      const going = await this.database.trial.count({
        where: { AND: [handedOver, { run: { experimentId } }] },
      });
      const most = Math.min(free, (concurrentTrials ?? free) - going);
      if (most <= 0) continue;
      const next = await this.database.trial.findMany({
        where: { state: 'planned', run: { experimentId } },
        select: { id: true },
        orderBy: { place: 'asc' },
        take: most,
      });
      for (const { id } of next) {
        // In this order: one that is on the queue and still planned is only handed over again.
        await this.queue.add(id);
        await this.states.move(id, 'planned', 'queued');
      }
      free -= next.length;
    }
  }
}
