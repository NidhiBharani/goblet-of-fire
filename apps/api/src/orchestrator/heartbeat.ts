import { statfs } from 'node:fs/promises';
import { Inject, Injectable, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { RedisConnection } from '../redis/redis-connection.js';
import { answerInTime } from '../answer-in-time.js';
import { ORCHESTRATOR_SETTINGS, type OrchestratorSettings } from './orchestrator-settings.js';
import { TrialContainers } from './trial-containers.js';

@Injectable()
export class Heartbeat implements OnModuleInit, OnModuleDestroy {
  private readonly started = new Date();
  private timer?: NodeJS.Timeout;
  constructor(
    @Inject(RedisConnection) private readonly redis: RedisConnection,
    @Inject(TrialContainers) private readonly containers: TrialContainers,
    @Inject(ORCHESTRATOR_SETTINGS) private readonly settings: OrchestratorSettings,
  ) {}
  onModuleInit() {
    const report = () => void this.report().catch(() => undefined);
    report();
    this.timer = setInterval(report, 5000);
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async report() {
    const [disk, containers] = await Promise.all([
      statfs('/').catch(() => null),
      answerInTime(this.containers.attemptsLeft()).then(
        () => true,
        () => false,
      ),
    ]);
    await this.redis.set(
      'orchestrator:status',
      JSON.stringify({
        started: this.started,
        workers: this.settings.concurrentTrials,
        containers,
        free: disk ? disk.bavail * disk.bsize : null,
        total: disk ? disk.blocks * disk.bsize : null,
      }),
      'EX',
      16,
    );
  }
}
