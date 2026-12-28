import {
  parseJudgeAgreementResult,
  isRubricResult,
  type JudgeAgreementRequest,
} from '@goblet/contracts';
import { z } from 'zod';
import type { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import type { Settings } from '../settings.js';
import { postForLong } from '../orchestrator/internal-call.js';
import { sameRealModel } from '../models/versions.js';
import { judgeChoice } from './judge-choice.js';
import { replyEvidence, humanMarks } from './judge.schema.js';
import { mark } from './mark.js';
import { replies } from './replies.js';

export async function calibrate(db: Database, settings: Settings, id: string) {
  const job = await db.judgeCalibration.findFirst({
    where: { id, state: { in: ['waiting', 'running'] } },
  });
  if (!job) return;
  const fail = (error: string) =>
    db.judgeCalibration.update({ where: { id }, data: { state: 'failed', error } });
  if (!job.projectId) return fail('Choose a project to pay for this calibration.');
  const judge = await judgeChoice(db, job.modelEntryId);
  if (!judge) return fail('Choose an approved judge.');
  const labels = z.array(z.object({ number: z.number(), labels: humanMarks })).parse(job.labels);
  const extra = await db.addedReply.findMany({
    where: { number: { in: labels.map((l) => l.number) }, state: 'labelled' },
    orderBy: { number: 'asc' },
  });
  const entries = [
    ...replies.map((entry) => ({
      ...entry,
      files: [],
      content: {
        sessions: [{ prompt: entry.question }],
        startingFiles: [],
        reasoning: '',
        answer: { finalAnswer: null, files: [], removedFiles: [], goodReplies: [], badReplies: [] },
        criteria: entry.criteria,
        passMark: 80,
      },
    })),
    ...extra.map(({ number, knownBad, evidence }) => ({
      number,
      knownBad,
      ...replyEvidence.parse(evidence),
    })),
  ];
  if (entries.length !== labels.length) return fail('A labelled reply is missing.');
  const marks = z
    .array(
      z.object({
        number: z.number(),
        rubric: z.custom<import('@goblet/contracts').RubricResult>(isRubricResult),
      }),
    )
    .parse(job.marks);
  let realModel = job.realModel;
  await db.judgeCalibration.update({ where: { id }, data: { state: 'running' } });
  for (const entry of entries.slice(marks.length)) {
    const { rubric, realModel: actual } = await mark(
      db,
      settings,
      judge,
      { projectId: job.projectId, purpose: 'calibration', workId: id },
      entry.content,
      entry.reply,
      entry.files,
      'trajectory' in entry ? { trajectory: entry.trajectory, scope: entry.scope } : {},
    );
    if (!rubric || !actual) return fail('The judge gave no usable marks.');
    if (realModel && !sameRealModel(realModel, actual))
      return fail('The real model changed. Calibrate again.');
    realModel = actual;
    marks.push({ number: entry.number, rubric });
    await db.judgeCalibration.update({
      where: { id },
      data: { realModel, marks: marks.map(toJson) },
    });
  }
  const request: JudgeAgreementRequest = {
    replies: entries.map(({ number, knownBad }) => {
      const human = labels.find((l) => l.number === number);
      const result = marks.find((m) => m.number === number)?.rubric;
      if (!result || !human) throw new Error('Missing marks.');
      return {
        number,
        known_bad: knownBad,
        passed: result.passed,
        marks: human.labels.map(({ id, met, note }) => {
          const judged = result.marks.find((m) => m.id === id);
          if (!judged) throw new Error('Missing criterion.');
          return { id, human: met, judge: judged.met, note };
        }),
      };
    }),
  };
  const figures = parseJudgeAgreementResult(
    await postForLong(
      'Grading',
      new URL('/judge-agreement', settings.gradingUrl).href,
      request,
      60000,
    ),
  );
  await db.judgeCalibration.update({
    where: { id },
    data: { figures: toJson(figures), state: figures.eligible ? 'eligible' : 'ineligible' },
  });
}
