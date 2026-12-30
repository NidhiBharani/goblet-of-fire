import { admitSpend } from '../experiments/project-budget.js';
import {
  parseJudgeResult,
  parseTraceEvent,
  type JudgeRequest,
  type StartingFile,
} from '@goblet/contracts';
import { z } from 'zod';
import type { Database } from '../database/database.js';
import { controlLink, platformTimeoutSeconds } from '../models/proxy-link.js';
import { observeRealModel, sameRealModel } from '../models/versions.js';
import { postForLong } from '../orchestrator/internal-call.js';
import type { Settings } from '../settings.js';
import type { VersionContent } from '../tasks/task.schema.js';
import type { Judge } from './judge-choice.js';

interface Context {
  projectId: string;
  purpose: 'judge' | 'rubric_test' | 'calibration';
  workId?: string;
  trialId?: string;
}
import type { Marking } from './judge.schema.js';
/** The grading service gets only a short-lived ticket for this model on gateway control. */
export async function mark(
  db: Database,
  settings: Settings,
  judge: Judge,
  context: Context,
  content: Pick<
    VersionContent,
    'sessions' | 'startingFiles' | 'reasoning' | 'answer' | 'criteria' | 'passMark'
  >,
  reply: string,
  files: StartingFile[] = [],
  evidence: Pick<JudgeRequest, 'trajectory' | 'scope'> = {},
): Promise<Marking> {
  const { modelEntryId, name: model } = judge;
  const result: Marking = {
    judgeModelEntryId: modelEntryId,
    realModel: judge.realModel,
    judgeCalibrated: judge.eligible,
    rubric: null,
  };
  const gateway = (path: string) =>
    new URL('/platform-calls/' + path, settings.gatewayControlUrl).href;
  const previousText =
    evidence.scope === 'task' &&
    evidence.trajectory?.some((t) => t.reply.trim() || t.files.some((f) => f.content.trim()));
  const empty = !previousText && !reply.trim() && !files.some((f) => f.content.trim());
  if (!empty) await admitSpend(db, context.projectId);
  let token: string | undefined;
  try {
    const link = empty ? undefined : await controlLink(db, settings);
    const timeout = platformTimeoutSeconds(settings, link);
    if (!empty) {
      const response = await fetch(gateway('issue'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ link, model }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      token = z.object({ token: z.guid() }).parse(await response.json()).token;
    }
    const { finalAnswer, files: solution, removedFiles } = content.answer;
    const request: JudgeRequest = {
      ...evidence,
      timeout_seconds: timeout,
      question: JSON.stringify({
        sessions: content.sessions,
        startingFiles: content.startingFiles,
      }),
      reasoning: content.reasoning,
      answer: JSON.stringify({ finalAnswer, files: solution, removedFiles }),
      criteria: content.criteria,
      pass_mark: content.passMark,
      reply,
      files,
      model,
      gateway: gateway('complete'),
      token: token ?? 'unused',
    };
    result.rubric = parseJudgeResult(
      await postForLong(
        'Judge',
        new URL('/judge', settings.gradingUrl).href,
        request,
        Math.min(2_147_483_647, timeout * 4000 + 10_000),
      ),
    ).rubric_result;
  } catch {
    result.rubric = null;
  }
  if (token) {
    const response = await fetch(gateway('records'), {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    const calls = z
      .array(z.unknown())
      .parse(await response.json())
      .map(parseTraceEvent);
    if (!calls.length) result.rubric = null;
    for (const call of calls) {
      if (call.type !== 'model_call') throw new Error('Missing judge record.');
      const real = call.real_model;
      await db.platformModelCall.create({
        data: {
          ...context,
          createdAt: new Date(call.time),
          modelEntryId,
          modelAskedFor: model,
          realModel: real,
          inputTokens: call.input_tokens,
          cachedInputTokens: call.cached_input_tokens ?? null,
          outputTokens: call.output_tokens,
          costUsd: call.cost_usd,
          durationMs: call.duration_ms,
          rateLimitWaitMs: call.rate_limit_wait_ms,
          retries: call.retries,
          ending: call.ending,
        },
      });
      if (real && !sameRealModel(result.realModel, real)) {
        await db.$transaction((tx) => observeRealModel(tx, modelEntryId, real));
        result.judgeCalibrated = false;
      }
      result.realModel = real;
    }
    if (!result.realModel || (context.purpose === 'judge' && !result.judgeCalibrated))
      result.rubric = null;
  }
  return result;
}
