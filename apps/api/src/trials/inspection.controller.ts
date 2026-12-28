import { trialTarget } from './trial-target.js';
import { BadRequestException, Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  trialPairSchema,
  type TrialPair,
  type ChangedFiles,
  type TrialComparison,
} from '../experiments/insight.schema.js';
import { readContent } from '../tasks/versions.js';
import { Trials } from './trials.js';
import type { TrialAnswer } from './trial.schema.js';
import { isDeepStrictEqual } from 'node:util';

@Controller('projects/:projectId')
export class InspectionController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Trials) private readonly trials: Trials,
  ) {}
  @Get('trials/:trialId/files')
  @Needs('experiment.view', trialTarget)
  async files(@Param('projectId') projectId: string, @Param('trialId') id: string) {
    return this.changes(await this.trials.read(projectId, id));
  }
  private async changes(trial: TrialAnswer): Promise<ChangedFiles> {
    const missing = trial.leftOut.find((l) => l.what === 'changed_files');
    if (missing) return { leftOutBy: missing.setting + ': ' + missing.value, files: [] };
    const output = trial.attempts.at(-1)?.output;
    const files: ChangedFiles['files'] = [];
    if (output) {
      const version = await this.db.taskVersion.findUniqueOrThrow({
        where: { id: trial.task.versionId },
      });
      const start = new Map(readContent(version).startingFiles.map((f) => [f.path, f.content]));
      for (const { path, content, size, omitted } of output.changedFiles) {
        const before = start.get(path) ?? null;
        files.push({
          path,
          change: before === null ? 'created' : 'changed',
          before,
          after: content,
          sizeBefore: before === null ? null : Buffer.byteLength(before),
          sizeAfter: content === null ? (size ?? null) : Buffer.byteLength(content),
          omitted: content === null ? (omitted ?? 'not_text') : null,
        });
      }
      for (const path of output.removedFiles) {
        const before = start.get(path) ?? null;
        files.push({
          path,
          change: 'deleted',
          before,
          after: null,
          sizeBefore: before === null ? null : Buffer.byteLength(before),
          sizeAfter: null,
          omitted: null,
        });
      }
    }
    return { leftOutBy: null, files };
  }

  @Get('trial-comparison')
  @Needs('experiment.view', projectInAddress)
  async compare(
    @Param('projectId') projectId: string,
    @Query({ schema: trialPairSchema }) q: TrialPair,
  ): Promise<TrialComparison> {
    const [left, right] = await Promise.all([
      this.trials.read(projectId, q.left),
      this.trials.read(projectId, q.right),
    ]);
    if (
      left.task.versionId !== right.task.versionId ||
      left.config.versionId === right.config.versionId
    )
      throw new BadRequestException('Choose two configs on the same task version.');
    const pairs = new Map<string, TrialComparison['steps'][number]>();
    function align(trial: TrialAnswer, side: 'left' | 'right') {
      let session = 1,
        step = 0;
      for (const event of trial.attempts.at(-1)?.trace ?? []) {
        if (event.type === 'session_started' && typeof event['session'] === 'number') {
          session = event['session'];
          step = 0;
        }
        if (event.type === 'model_call') step++;
        const key = String(session) + '/' + String(step);
        const row: TrialComparison['steps'][number] = pairs.get(key) ?? {
          session,
          step,
          left: [],
          right: [],
          same: false,
        };
        row[side].push(event);
        pairs.set(key, row);
      }
    }
    align(left, 'left');
    align(right, 'right');
    const steps = [...pairs.values()].sort((a, b) => a.session - b.session || a.step - b.step);
    for (const row of steps)
      row.same = isDeepStrictEqual(row.left.map(action), row.right.map(action));
    const first = steps.find((s) => !s.same);
    return {
      left,
      right,
      steps,
      firstDifference: first ? { session: first.session, step: first.step } : null,
      files: { left: await this.changes(left), right: await this.changes(right) },
    };
  }
}

// Compare what the agent did. Call ids, timing and the configs themselves vary even for identical steps.
function action(event: TrialComparison['steps'][number]['left'][number]) {
  if (event.type === 'model_call') return { type: event.type, ending: event['ending'] };
  if (event.type === 'session_started') return { type: event.type };
  // A harness writes the name of its model into its own instructions.
  if (event.type === 'message' && event['sender'] === 'system') return { type: event.type };
  return Object.fromEntries(
    Object.entries(event).filter(([key]) => !['time', 'duration_ms', 'call_id'].includes(key)),
  );
}
