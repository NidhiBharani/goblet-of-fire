import { enforceBudget } from '../experiments/project-budget.js';
import { Emails } from '../email/emails.js';
import { SETTINGS, type Settings } from '../settings.js';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Database } from '../database/database.js';
import { mayStart } from '../experiments/may-run.js';
import { TrialQueue } from '../trials/trial-queue.js';
import { TrialStates } from '../trials/trial-states.js';
import { handedOver, readyForOracleGrade, unfinished } from '../trials/unfinished.js';
import { checkProxy } from './proxy-outage.js';
import { ModelGateway } from './model-gateway.js';
import { ORCHESTRATOR_SETTINGS, type OrchestratorSettings } from './orchestrator-settings.js';

/** How long an experiment that has just started waits for its first trials, at most. */
const LOOK_EVERY_MS = 1_000;

/**
 * Decides which trial of the running experiments starts next, and hands it to the queue only when
 * there is a place for it. What waits, what is going, whose turn it is and what has a result it reads
 * from the database each time (ADR-0014), and which models are rate limited from the model gateway.
 * So it remembers nothing and an orchestrator that dies loses nothing. It also completes an
 * experiment once each of its trials has a result.
 */
@Injectable()
export class Dispatcher {
  private readonly logger = new Logger(Dispatcher.name);
  private looking = false;
  private lookAgain = false;
  /** The trials that have just left the queue. */
  private readonly left = new Set<string>();

  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(Database) private readonly database: Database,
    @Inject(TrialQueue) private readonly queue: TrialQueue,
    @Inject(TrialStates) private readonly states: TrialStates,
    @Inject(ModelGateway) private readonly gateway: ModelGateway,
    @Inject(ORCHESTRATOR_SETTINGS) private readonly orchestrator: OrchestratorSettings,
  ) {}

  /** Looks now and from then on, for as long as the orchestrator runs. */
  start(): void {
    setInterval(() => void this.look(), LOOK_EVERY_MS);
    void this.look();
    // An unanswered probe must not hold up experiments that can still run.
    const probe = async () => {
      try {
        await checkProxy(this.database, this.gateway);
      } catch {
        this.logger.warn('Cannot check the proxy link, and will try again.');
      } finally {
        setTimeout(() => void probe(), this.orchestrator.proxyCheckMs);
      }
    };
    void probe();
  }

  /**
   * To call when a trial has left the queue, so that its place does not stay empty until the next
   * look. A trial can still be waiting for a start or for Oracle marks.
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
        await this.resumeOracleGrades();
        await this.completeExperiments();
        const budgets = await this.database.projectBudget.findMany({
          distinct: ['projectId'],
          select: { projectId: true, amountUsd: true },
          orderBy: [{ savedAt: 'desc' }, { id: 'desc' }],
        });
        for (const row of budgets)
          if (row.amountUsd)
            await this.database.$transaction((tx) => enforceBudget(tx, row.projectId));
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

  /** A submitted mark may arrive before the previous job leaves Redis or during an outage.
   * Trial IDs deduplicate deliveries. Grading can finish even if new starts are paused. */
  private async resumeOracleGrades(): Promise<void> {
    const ready = await this.database.trial.findMany({
      where: readyForOracleGrade,
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { place: 'asc' }],
      take: this.orchestrator.concurrentTrials,
    });
    for (const { id } of ready) await this.queue.add(id);
  }

  private async completeExperiments(): Promise<void> {
    await this.database.$transaction(async (tx) => {
      const completed = await tx.experiment.updateManyAndReturn({
        where: { state: 'running', runs: { none: { trials: { some: unfinished } } } },
        data: { state: 'completed' },
        select: { id: true, projectId: true, name: true, owner: { select: { email: true } } },
      });
      await tx.runEvent.createMany({
        data: completed.map(({ id: experimentId }) => ({ experimentId, type: 'completed' })),
      });
      for (const item of completed) {
        const link = new URL(
          `/projects/${item.projectId}/experiments/${item.id}/run`,
          this.settings.publicUrl,
        );
        await Emails.queue(tx, {
          kind: 'experiment_status',
          to: item.owner.email,
          text: `${item.name} has finished.
${link.href}`,
        });
      }
    });
  }

  /**
   * Gives the free places away one at a time. The running experiments take turns: the one that got
   * a place longest ago is next, if it has a trial that can start and is under its own number of
   * concurrent trials. A trial can start when its model has no rate limit that a call waits on.
   */
  private async fillPlaces(): Promise<void> {
    // The next turn first.
    const running = await this.database.experiment.findMany({
      where: { state: 'running' },
      select: { id: true, concurrentTrials: true },
      orderBy: [
        { lastTurnAt: { sort: 'asc', nulls: 'first' } },
        { lockedAt: 'asc' },
        { id: 'asc' },
      ],
    });
    if (running.length === 0) return;
    // A trial started from a task's page takes a place too.
    const taken = await this.database.trial.count({ where: handedOver });
    let free = this.orchestrator.concurrentTrials - taken;
    if (free <= 0) return;
    const limitedModels = await this.gateway.rateLimitedModels();

    const turns: { id: string; own: number }[] = [];
    for (const { id, concurrentTrials } of running) {
      const going = await this.database.trial.count({
        where: { AND: [handedOver, { run: { experimentId: id } }] },
      });
      turns.push({ id, own: (concurrentTrials ?? free) - going });
    }
    while (free > 0) {
      const turn = turns.shift();
      if (!turn) return;
      if (turn.own <= 0 || !(await this.startNext(turn.id, limitedModels))) continue;
      free -= 1;
      turns.push({ ...turn, own: turn.own - 1 });
    }
  }

  /** Hands over the next trial of an experiment in its run order, if it has one that can start. */
  private async startNext(experimentId: string, limitedModels: string[]): Promise<boolean> {
    const next = await this.database.trial.findFirst({
      where: {
        state: 'planned',
        run: {
          experimentId,
          OR: [
            { configVersion: { NOT: { settings: { path: ['memoryMode'], equals: 'shared' } } } },
            // A shared-memory successor needs the previous trial's committed result, even if
            // that trial released its worker to wait for the Oracle.
            { trials: { none: { AND: [unfinished, { state: { not: 'planned' } }] } } },
          ],
        },
        configVersion: { modelEntry: { name: { notIn: limitedModels } } },
      },
      select: { id: true },
      orderBy: { place: 'asc' },
    });
    if (!next) return false;
    const allowed = await this.database.$transaction(async (transaction) => {
      if (!(await mayStart(transaction, experimentId))) return false;
      await transaction.experiment.update({
        where: { id: experimentId },
        data: { lastTurnAt: new Date() },
      });
      return true;
    });
    if (!allowed) return false;
    // In this order: one that is on the queue and still planned is only handed over again.
    await this.queue.add(next.id);
    await this.states.move(next.id, 'planned', 'queued');
    return true;
  }
}
