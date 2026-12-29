import type { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { judgeChoice } from '../judge/judge-choice.js';
import { mark } from '../judge/mark.js';
import type { Settings } from '../settings.js';
import { rubricAt } from '../tasks/reference.js';
import { readContent } from '../tasks/versions.js';
import { marks } from './rubric.schema.js';

/** Resume at the first unsaved mark. A disagreement is within one reply, never across replies. */
export async function testRubric(db: Database, settings: Settings, id: string) {
  const claimed = await db.rubricTest.updateMany({
    where: { id, state: { in: ['waiting', 'running'] } },
    data: { state: 'running' },
  });
  if (!claimed.count) return;
  const job = await db.rubricTest.findUniqueOrThrow({ where: { id } });
  const { versionId, replyIds } = job;
  const version = await db.taskVersion.findUniqueOrThrow({
    where: { id: versionId },
    include: { task: true },
  });
  const c = rubricAt(readContent(version), job.step);
  if (!c) throw new Error('A saved rubric test requires a rubric.');
  const results = marks.parse(job.results);
  const judge = await judgeChoice(db, job.modelEntryId);
  const inconsistent = new Set<string>();
  for (const replyId of replyIds) {
    const { reply } = await db.testReply.findUniqueOrThrow({ where: { id: replyId } });
    const repeated = results.filter((m) => m.replyId === replyId);
    while (repeated.length < 3) {
      const result =
        judge &&
        (await mark(
          db,
          settings,
          judge,
          { projectId: version.task.projectId, purpose: 'rubric_test', workId: id },
          c,
          reply,
        ));
      if (!result?.rubric) {
        await db.rubricTest.update({ where: { id }, data: { state: 'failed' } });
        return;
      }
      const saved = { replyId, rubric: result.rubric, judgeCalibrated: result.judgeCalibrated };
      results.push(saved);
      repeated.push(saved);
      await db.rubricTest.update({ where: { id }, data: { results: results.map(toJson) } });
    }
    for (const criterion of c.criteria) {
      const values = new Set(
        repeated.map((r) => r.rubric.marks.find((m) => m.id === criterion.id)?.met),
      );
      if (values.size > 1) inconsistent.add(criterion.id);
    }
  }
  const total = c.criteria.length,
    consistent = total - inconsistent.size;
  const consistency = {
    total,
    consistent,
    inconsistent: [...inconsistent],
    label: String(consistent) + ' of ' + String(total) + ' criteria',
  };
  await db.$transaction(async (tx) => {
    await tx.rubricTest.update({ where: { id }, data: { state: 'completed', consistency } });
    await tx.taskVersionState.update({ where: { versionId }, data: { consistency } });
  });
}
