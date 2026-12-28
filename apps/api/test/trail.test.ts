import { startGradingService, type RunningService } from './services.js';
let grading: RunningService;
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { newPassword, Platform, sampleProject, usePasswordLink, Visitor } from './platform.js';
import { containsRow } from './contains-row.js';
import {
  modelConfigVersionSchema,
  harnessConfigVersionSchema,
} from '../src/configs/config.schema.js';
import { draftBody } from '../src/trail/trail.schema.js';

let platform: Platform,
  app: NestExpressApplication,
  admin: Visitor,
  engineer: Visitor,
  reviewer: Visitor,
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
  reviewer = new Visitor(started.origin);
  await reviewer.signIn('reviewer@test.example', password);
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
    'model_config',
    'harness_config',
    'config',
    'profile',
    'skill',
    'seed_memory',
    'model_entry',
    'harness_build',
    'adapter_map',
  ])
    expect(await get('trail?kind=' + kind, reviewer)).toMatchObject({ total: 0, entries: [] });
  for (const kind of [
    'model_config',
    'harness_config',
    'config',
    'model_entry',
    'harness_build',
    'adapter_map',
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
test('an engineer reads the whole trail, with the versions of model entries in it', async () => {
  const read = z.object({
    entries: entry.extend({ kind: z.string() }).array(),
    cursor: z.string().nullable(),
  });
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const page = read.parse(await get('trail' + (cursor ? '?cursor=' + cursor : ''), engineer));
    seen.push(...page.entries.map((e) => e.kind));
    cursor = page.cursor;
  } while (cursor);
  expect(seen).toContain('model_entry');
  expect(seen).toContain('model_config');
  expect(seen).toContain('harness_config');
  expect(seen).not.toContain('config');
  expect(seen).not.toContain('profile');
});
test('the five parts track their last change and redact only protected values', async () => {
  const [v] = await entries('task');
  if (!v) throw new Error('Missing task');
  const path = 'tasks/' + v.itemId;
  const draft = await admin.call('POST', root + path + '/draft', { fromVersionId: v.versionId });
  const { content } = z.object({ content: draftBody }).parse(draft.body);
  const steps = z.array(draftBody).parse(content.steps);
  const next = {
    ...content,
    steps: [
      {
        ...steps[0],
        reasoning: 'Calculate it',
        answer: { finalAnswer: 'private answer' },
        criteria: [{ id: 'a', text: 'Right', passExample: 'private example' }],
        checks: [
          { name: 'total', type: 'final_answer_matches', pattern: 'public rule' },
          {
            name: 'tests',
            type: 'unit_tests',
            test_files: [{ path: 'test.py', content: 'private test' }],
            command: 'python test.py',
          },
        ],
      },
      ...steps.slice(1),
    ],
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
    expect(JSON.stringify(answer)).not.toContain('private test');
    expect(JSON.stringify(answer)).not.toContain('private answer');
    expect(JSON.stringify(answer)).not.toContain('private example');
    expect(JSON.stringify(answer)).toContain('public rule');
  }
  expect(JSON.stringify(await get(filter))).toContain('private example');
});

async function start(kind: string, fromVersionId: string, who = admin) {
  const response = await who.call('POST', root + 'drafts', { kind, fromVersionId });
  return z.object({ id: z.string(), content: draftBody }).parse(response.body);
}
test('only the editor sees a draft, including through save, and a delayed save needs the latest version', async () => {
  const [first] = await entries('seed_memory');
  if (!first) throw new Error('No seed memory');
  const { versionId } = first;
  const draft = await start('seed_memory', versionId, engineer);
  const path = 'drafts/' + draft.id;
  expect(JSON.stringify(await get('drafts', engineer))).toContain(draft.id);
  expect(JSON.stringify(await get('drafts'))).not.toContain(draft.id);
  for (const [method, suffix] of [
    ['GET', ''],
    ['PUT', ''],
    ['GET', '/review'],
    ['POST', '/save'],
    ['DELETE', ''],
  ] as const) {
    expect(
      (
        await admin.call(
          method,
          root + path + suffix,
          method === 'GET' ? undefined : { reason: 'Attempt', seenVersionId: versionId },
        )
      ).status,
    ).toBe(404);
  }
  expect((await engineer.call('PUT', root + path, { text: 'New instructions' })).status).toBe(200);
  const save = (reason: string, seenVersionId: string) =>
    engineer.call('POST', root + path + '/save', { reason, seenVersionId });
  for (const reason of ['  ', 'two\nlines'])
    expect((await save(reason, versionId)).status).toBe(400);
  const another = await start('seed_memory', versionId);
  await admin.call('PUT', root + 'drafts/' + another.id, { text: 'Other instructions' });
  const saved = await admin.call('POST', root + 'drafts/' + another.id + '/save', {
    reason: 'Other change',
    seenVersionId: versionId,
  });
  const second = z.object({ versionId: z.string() }).parse(saved.body);
  expect((await save('Too soon', versionId)).status).toBe(409);
  expect(await get(path + '/review', engineer)).toMatchObject({
    effect: { kind: 'none' },
    newer: {
      version: { versionId: second.versionId },
      differences: [{ after: 'Other instructions' }],
    },
  });
  const third = await save('Seen', second.versionId);
  expect(third.body).toMatchObject({
    number: 3,
    startedFromId: versionId,
    text: 'New instructions',
  });
  const latest = z.object({ versionId: z.string() }).parse(third.body);
  const restore = await start('seed_memory', versionId, engineer);
  expect(
    (
      await engineer.call('POST', root + 'drafts/' + restore.id + '/save', {
        reason: 'Restore',
        seenVersionId: latest.versionId,
      })
    ).body,
  ).toMatchObject({ number: 4, startedFromId: versionId, text: draft.content.text });
  expect(await get('trail?kind=seed_memory&itemId=' + first.itemId)).toMatchObject({ total: 4 });
});
test('the same task draft previews the widest effect and shows both check rules', async () => {
  const [first] = await entries('task');
  if (!first) throw new Error('No task');
  const fromVersionId = first.versionId;
  expect(
    (await engineer.call('POST', root + 'drafts', { kind: 'task', fromVersionId })).status,
  ).toBe(403);
  const draft = await start('task', fromVersionId);
  const path = 'drafts/' + draft.id;
  expect(await get('tasks/' + first.itemId + '/draft')).toMatchObject({ id: draft.id });
  const checks = [{ type: 'final_answer_matches', name: 'new', pattern: 'updated rule' }];
  const steps = z.array(draftBody).parse(draft.content.steps);
  for (const change of [
    { reasoning: 'Why' },
    { answer: { finalAnswer: 'Answer' } },
    { criteria: [{ id: 'new', text: 'Required' }] },
    { checks },
    { checks, prompt: 'Different question' },
  ]) {
    await admin.call('PUT', root + path, {
      ...draft.content,
      steps: [{ ...steps[0], ...change }, ...steps.slice(1)],
    });
    const review = await get(path + '/review');
    expect(review).toMatchObject({
      effect: {
        kind: 'prompt' in change ? 'rerun_task' : 'rescore',
        free: 'checks' in change && !('prompt' in change),
      },
    });
    if ('checks' in change && !('prompt' in change)) {
      const diff = z
        .object({ differences: z.array(z.object({ before: z.string(), after: z.string() })) })
        .parse(review).differences;
      expect(diff).toHaveLength(1);
      expect(diff[0]?.before).toContain('pattern');
      expect(diff[0]?.after).toContain('updated rule');
    }
  }
  expect((await admin.call('DELETE', root + path)).status).toBe(200);
  expect((await admin.call('GET', root + 'tasks/' + first.itemId + '/draft')).status).toBe(404);
});
test('historical configs and profiles remain readable without offering a draft', async () => {
  for (const kind of ['config', 'profile']) {
    const [version] = await entries(kind);
    if (!version) throw new Error('Missing legacy ' + kind);
    const fromVersionId = version.versionId;
    expect((await admin.call('POST', root + 'drafts', { kind, fromVersionId })).status).toBe(400);
    expect(
      await get('versions/compare?kind=' + kind + '&a=' + fromVersionId + '&b=' + fromVersionId),
    ).toMatchObject({ a: { versionId: fromVersionId }, b: { versionId: fromVersionId } });
  }
});
test('a harness config needs new runs and compares one or several settings', async () => {
  const configs = harnessConfigVersionSchema.array().parse(await get('harness-configs'));
  const house = configs.find((c) => c.name === 'House harness');
  if (!house) throw new Error('Missing config');
  let latest = house.versionId;
  for (const stepBudget of [21, 22]) {
    const draft = await start('harness_config', latest, engineer);
    const path = 'drafts/' + draft.id;
    const settings = draftBody.parse(draft.content.settings);
    await engineer.call('PUT', root + path, {
      ...draft.content,
      settings: { ...settings, stepBudget, ...(stepBudget === 22 ? { tokenBudget: 120000 } : {}) },
    });
    expect(await get(path + '/review', engineer)).toMatchObject({ effect: { kind: 'new_runs' } });
    const saved = await engineer.call('POST', root + path + '/save', {
      reason: 'Reduce limits',
      seenVersionId: latest,
    });
    latest = z.object({ versionId: z.string() }).parse(saved.body).versionId;
    expect(
      await get('versions/compare?kind=harness_config&a=' + house.versionId + '&b=' + latest),
    ).toMatchObject({ oneThingChanged: stepBudget === 21 });
  }
});

test('a pin change names both catalog versions and lists only the config versions using each entry', async () => {
  const models = modelConfigVersionSchema.array().parse(await get('model-configs'));
  const base = models.find((m) => m.name === 'House model');
  const second = models.find((m) => m.name === 'Second model');
  if (!base || !second) throw new Error('Missing saved models');
  const next = modelConfigVersionSchema.parse(
    (
      await engineer.call('POST', root + 'model-configs/' + base.configId + '/versions', {
        baseVersionId: base.versionId,
        settings: base.settings,
        modelEntryVersionId: second.modelEntryVersionId,
        reason: 'Use a different model',
      })
    ).body,
  );
  expect(
    await get('versions/compare?kind=model_config&a=' + base.versionId + '&b=' + next.versionId),
  ).toMatchObject({
    oneThingChanged: true,
    differences: [
      { part: 'model', name: 'Model entry', before: 'deepseek-v4-pro v1', after: 'qwen4-max v1' },
    ],
  });
  expect(await get('trail?kind=model_entry&itemId=' + base.modelEntryId)).toMatchObject({
    entries: [
      { usedBy: { configs: [{ kind: 'model_config', versionId: base.versionId, number: 1 }] } },
    ],
  });
});

test('a harness change names exact build, skill and memory pins and keeps both versions in history', async () => {
  const versions = harnessConfigVersionSchema.array().parse(await get('harness-configs'));
  const first = versions.find((v) => v.name === 'File analysis');
  const other = versions.find((v) => v.name === 'Coding');
  const build = versions.find((v) => v.name === 'Second build');
  if (!first || !other || !build) throw new Error('Missing saved harnesses');
  const next = harnessConfigVersionSchema.parse(
    (
      await engineer.call('POST', root + 'harness-configs/' + first.configId + '/versions', {
        baseVersionId: first.versionId,
        harnessBuildId: build.harnessBuildId,
        settings: {
          ...first.settings,
          skillVersionIds: other.settings.skillVersionIds,
          seedMemoryVersionId: other.settings.seedMemoryVersionId,
          stepBudget: 21,
        },
        reason: 'Prepare releases',
      })
    ).body,
  );
  const differences: unknown = expect.arrayContaining([
    { part: 'harness', name: 'Harness build', before: 'hermes 1.1.1', after: 'hermes 1.1.0' },
    {
      part: 'settings',
      name: 'Skills',
      before: 'monthly-report v1',
      after: 'prepare-release v1',
    },
    { part: 'settings', name: 'Seed memory', before: 'File analysis v1', after: 'Coding v1' },
    { part: 'settings', name: 'step budget', before: '30', after: '21' },
  ]);
  expect(await get('trail?kind=harness_config&itemId=' + first.configId)).toMatchObject({
    entries: [
      {
        versionId: next.versionId,
        startedFromId: first.versionId,
        effect: { kind: 'new_runs' },
        differences,
      },
      { versionId: first.versionId, effect: { kind: 'none' } },
    ],
  });
  const skill = first.settings.skillVersionIds[0];
  const usage = z
    .object({
      entries: z.array(entry.extend({ usedBy: z.object({ configs: z.unknown().array() }) })),
    })
    .parse(await get('trail?kind=skill'));
  expect(usage.entries.find((v) => v.versionId === skill)?.usedBy.configs).toEqual(
    containsRow({ kind: 'harness_config', versionId: first.versionId }),
  );
});
