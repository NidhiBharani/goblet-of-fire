import { startGradingService, type RunningService } from './services.js';
let grading: RunningService;
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { newPassword, Platform, sampleProject, usePasswordLink, Visitor } from './platform.js';
import { draftBody } from '../src/trail/trail.schema.js';

let platform: Platform,
  app: NestExpressApplication,
  admin: Visitor,
  engineer: Visitor,
  root: string;
beforeAll(async () => {
  const password = newPassword();
  grading = await startGradingService();
  platform = await Platform.start({
    GRADING_URL: grading.url,
    SECRETS_KEY: newPassword(),
    TEST_TASKS: '1',
    TEST_ACCOUNTS_PASSWORD: password,
  });
  const started = await platform.startApi();
  app = started.app;
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  engineer = new Visitor(started.origin);
  await engineer.signIn('engineer@test.example', password);
  root = '/api/projects/' + (await sampleProject(engineer)) + '/';
});
afterAll(async () => {
  await app.close();
  await platform.stop();
  await grading.stop();
});
const get = async (path: string, who = admin) => (await who.call('GET', root + path)).body;
const entry = z.object({
  itemId: z.string(),
  versionId: z.string(),
  number: z.number().nullable(),
  savedById: z.string().nullable(),
});
async function entries(kind: string) {
  return z.object({ entries: entry.array() }).parse(await get('trail?kind=' + kind)).entries;
}
test('only visible sources appear, including usage and empty filters', async () => {
  for (const kind of [
    'config',
    'model_entry',
    'harness_build',
    'profile',
    'seed_memory',
    'skill',
    'task',
    'task_set',
  ]) {
    const rows = await entries(kind);
    const first = rows[0];
    if (!first) throw new Error('No ' + kind);
    const other =
      rows.find((r) => r.itemId === first.itemId && r.versionId !== first.versionId) ?? first;
    expect(
      await get(
        'versions/compare?kind=' + kind + '&a=' + other.versionId + '&b=' + first.versionId,
      ),
    ).toMatchObject({ a: { versionId: other.versionId }, b: { versionId: first.versionId } });
  }
  for (const changed of [
    'model',
    'harness',
    'settings',
    'question',
    'reasoning',
    'answer',
    'criteria',
    'checks',
    'judge',
  ]) {
    const q = 'trail?changed=' + changed + '&by=00000000-0000-0000-0000-000000000000';
    expect(await get(q)).toMatchObject({ entries: [], total: 0, countByPart: { [changed]: 0 } });
  }
  for (const kind of ['model_entry', 'harness_build']) {
    const rows = z
      .object({
        entries: z.array(
          z.object({
            usedBy: z.object({ configs: z.array(z.unknown()) }),
            effect: z.object({ kind: z.string() }),
          }),
        ),
      })
      .parse(await get('trail?kind=' + kind));
    expect(rows.entries.some((e) => e.usedBy.configs.length && e.effect.kind === 'none')).toBe(
      true,
    );
  }
  const [a, b] = await entries('config');
  if (!a || !b) throw new Error('Missing configs');
  expect(
    (
      await admin.call(
        'GET',
        root + 'versions/compare?kind=config&a=' + a.versionId + '&b=' + b.versionId,
      )
    ).status,
  ).toBe(400);
  expect(await get('configs/' + a.itemId + '/versions')).toMatchObject([{ runs: [] }]);
  for (const method of ['PUT', 'DELETE'])
    expect((await admin.call(method, root + 'trail/' + a.versionId, {})).status).toBe(404);
});
test('the five parts track their last change and redact only protected values', async () => {
  const [v] = await entries('task');
  if (!v) throw new Error('Missing task');
  const path = 'tasks/' + v.itemId;
  const draft = await admin.call('POST', root + path + '/draft', { fromVersionId: v.versionId });
  const { content } = z.object({ content: draftBody }).parse(draft.body);
  const next = {
    ...content,
    reasoning: 'Calculate it',
    answer: { finalAnswer: 'private answer' },
    criteria: [{ id: 'a', text: 'Right', passExample: 'private example' }],
    checks: [{ name: 'total', type: 'final_answer_matches', pattern: 'public rule' }],
  };
  await admin.call('PUT', root + path + '/draft', next);
  const save = await admin.call('POST', root + path + '/versions', {
    note: 'Explain scoring',
    basedOnVersionId: v.versionId,
  });
  const { versionId } = z.object({ versionId: z.string() }).parse(save.body);
  const versions = await get(path + '/versions', engineer);
  const history = z.array(z.object({ parts: z.record(z.string(), z.unknown()) })).parse(versions);
  expect(history[0]?.parts).toMatchObject({
    question: { state: 'unchanged', since: 1 },
    reasoning: { state: 'changed', since: 2 },
    answer: { state: 'changed', value: { hidden: true } },
    criteria: { state: 'changed' },
    checks: { state: 'changed' },
  });
  expect(history[1]?.parts).toMatchObject({ question: { state: 'first', since: 1 } });
  const compare = await get(
    'versions/compare?kind=task&a=' + v.versionId + '&b=' + versionId,
    engineer,
  );
  expect(compare).toMatchObject({ unchanged: ['question'], oneThingChanged: null });
  const [latest] = await entries('task');
  const filter = 'trail?kind=task&changed=checks&by=' + String(latest?.savedById);
  const trail = await get(filter, engineer);
  expect(trail).toMatchObject({
    total: 1,
    entries: [
      { reason: 'Explain scoring', number: 2, versionId, effect: { kind: 'rescore', free: false } },
    ],
  });
  for (const answer of [versions, compare, trail]) {
    expect(JSON.stringify(answer)).not.toContain('private answer');
    expect(JSON.stringify(answer)).not.toContain('private example');
    expect(JSON.stringify(answer)).toContain('public rule');
  }
  expect(JSON.stringify(await get(filter))).toContain('private example');
});
