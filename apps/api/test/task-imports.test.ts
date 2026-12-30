import { startGradingService } from './services.js';
import { crc32, deflateRawSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from 'vitest';
import readExcel from 'read-excel-file/node';
import writeExcel, { type Row } from 'write-excel-file/node';
import { z } from 'zod';
import { newPassword, sampleProject, Platform, usePasswordLink, Visitor } from './platform.js';
import {
  importPreviewSchema,
  privateDraftSchema,
  taskListSchema,
} from '../src/tasks/task.schema.js';

const manifest = `key: SUM-01
name: Add three amounts
agent: Retired helper
tags: { focus: Arithmetic, measures: control }
review_mode: none
network: { policy: no_internet }
limits: { steps: 2, minutes: 1, memory_gb: 1 }
checks:
  - { name: Total, type: final_answer_equals, expected: "The total is 42." }
`;
const files = {
  'task.yaml': manifest,
  'prompt.md': 'Add 12, 9 and 21. Reply exactly “The total is N.” with N replaced by the sum.',
  'solution/answer.md': 'The total is 42.',
};
function folder() {
  const form = new FormData();
  for (const [path, text] of Object.entries(files))
    form.append('files', new Blob([text]), 'SUM-01/' + path);
  return form;
}
// Write real deflated ZIP entries, including names and Unix modes refused by the reader.
function zip(extra?: { name: string; text: string; link?: boolean }) {
  const items: { name: string; text: string; link?: boolean }[] = Object.entries(files).map(
    ([path, text]) => ({ name: 'SUM-01/' + path, text }),
  );
  if (extra) items.push(extra);
  const records: Buffer[] = [],
    directory: Buffer[] = [];
  let offset = 0;
  for (const item of items) {
    const path = Buffer.from(item.name),
      raw = Buffer.from(item.text),
      compressed = deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(path.length, 26);
    records.push(local, path, compressed);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50);
    header.writeUInt16LE(0x0314, 4);
    local.copy(header, 6, 4);
    header.writeUInt16LE(item.link ? 0o120777 : 0o100644, 40);
    header.writeUInt32LE(offset, 42);
    directory.push(header, path);
    offset += local.length + path.length + compressed.length;
  }
  const index = Buffer.concat(directory),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(items.length, 8);
  end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  const data = Buffer.concat([...records, index, end]);
  const form = new FormData();
  form.append('zip', new Blob([new Uint8Array(data)]), 'tasks.zip');
  return form;
}
test('folder, archive and private server imports use one atomic import and keep prior versions', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'goblet-import-'));
  const root = join(directory, 'private');
  const platform = await Platform.start({ TASKS_FOLDER: root });
  const { app, origin } = await platform.startApi();
  try {
    const admin = new Visitor(origin);
    await usePasswordLink(admin, await platform.setUp({ samples: true }), newPassword());
    const project =
      z
        .object({ projects: z.array(z.object({ id: z.string() })) })
        .parse((await admin.call('GET', '/api/session')).body).projects[0]?.id ?? '';
    const base = '/api/projects/' + project;
    const path = base + '/task-imports';
    const other = await admin.call('POST', base + '/task-sets', { name: 'Arithmetic' });
    const { id: taskSetId } = z.object({ id: z.guid() }).parse(other.body);
    const target = path + '?taskSetId=' + taskSetId;
    const serverFolder = path + '/shipped?taskSetId=' + taskSetId;
    expect(await admin.call('POST', serverFolder)).toMatchObject({
      status: 422,
      body: { problems: [{ message: 'Cannot read the configured task import folder.' }] },
    });
    mkdirSync(root);
    expect(await admin.call('POST', serverFolder)).toMatchObject({
      status: 201,
      body: { items: [] },
    });
    const agents = await admin.call('GET', base + '/agents');
    const preview = await admin.upload(target, folder());
    expect(preview.body).toMatchObject({
      taskSetId,
      items: [{ action: 'create', key: 'SUM-01', name: 'Add three amounts' }],
    });
    expect((await admin.call('GET', base + '/tasks')).body).toEqual([]);
    expect((await admin.upload(path, folder())).status).toBe(400);
    const foreign = await admin.call('POST', '/api/projects', { name: 'Elsewhere' });
    const foreignId = z.object({ id: z.guid() }).parse(foreign.body).id;
    expect((await admin.upload(path + '?taskSetId=' + foreignId, folder())).status).toBe(404);
    const broken = folder();
    broken.append(
      'files',
      new Blob([manifest.replace('SUM-01', 'BAD').replace('minutes: 1', 'minutes: ten')]),
      'BAD/task.yaml',
    );
    expect(await admin.upload(target, broken)).toMatchObject({
      status: 422,
      body: {
        problems: [{ file: 'BAD/prompt.md' }, { field: 'limits.minutes' }, { field: 'answer' }],
      },
    });
    for (const extra of [
      { name: '../escape', text: 'x' },
      { name: 'SUM-01/files/huge', text: 'x'.repeat(11_000_000) },
      { name: 'SUM-01/link', link: true, text: 'target' },
    ]) {
      expect((await admin.upload(target, zip(extra))).status).toBe(422);
    }
    expect((await admin.call('GET', base + '/tasks')).body).toEqual([]);
    const confirm = '&confirm=' + importPreviewSchema.parse(preview.body).token;
    const draft = privateDraftSchema
      .array()
      .parse((await admin.upload(target + confirm, folder())).body)[0];
    expect((await admin.upload(target + confirm, folder())).status).toBe(409);
    const list = async () => taskListSchema.parse((await admin.call('GET', base + '/tasks')).body);
    expect((await list()).find((t) => t.taskId === draft?.taskId)).toMatchObject({
      taskSetId,
      key: 'SUM-01',
      agent: null,
    });
    expect(await admin.call('GET', base + '/agents')).toEqual(agents);
    const versions = base + '/tasks/' + (draft?.taskId ?? '') + '/versions';
    const saved = await admin.call('POST', versions, {
      note: 'First version',
      basedOnVersionId: null,
    });
    const { versionId } = z.object({ versionId: z.string() }).parse(saved.body);
    const archive = importPreviewSchema.parse((await admin.upload(target, zip())).body);
    expect(archive.items).toMatchObject([
      { action: 'update', taskId: draft?.taskId, basedOnVersionId: versionId },
    ]);
    expect(await admin.upload(target + '&confirm=' + archive.token, zip())).toMatchObject({
      body: [{ taskId: draft?.taskId, basedOnVersionId: versionId }],
    });
    mkdirSync(join(root, 'SUM-01/solution'), { recursive: true });
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(root, 'SUM-01', name), text);
    const before = await list();
    await platform.setUp({ samples: true });
    expect(await list()).toEqual(before);
    const repeat = importPreviewSchema.parse((await admin.call('POST', serverFolder)).body);
    expect(repeat.items).toMatchObject([
      { action: 'update', taskId: draft?.taskId, hasDraft: true },
    ]);
    expect(await admin.call('POST', serverFolder + '&confirm=' + repeat.token)).toMatchObject({
      body: [{ source: 'imported', basedOnVersionId: versionId }],
    });
    expect((await admin.call('GET', versions)).body).toHaveLength(1);
    const sameKey = path + '?taskSetId=' + project;
    const copy = importPreviewSchema.parse((await admin.upload(sameKey, folder())).body);
    expect(copy.items).toMatchObject([{ action: 'create', key: 'SUM-01' }]);
    const copied = privateDraftSchema
      .array()
      .parse((await admin.upload(sameKey + '&confirm=' + copy.token, folder())).body)[0];
    expect(copied?.taskId).not.toEqual(draft?.taskId);
    expect(
      (await list())
        .filter((t) => t.key === 'SUM-01')
        .map((t) => t.taskSetId)
        .sort(),
    ).toEqual([taskSetId, project].sort());
    const privateDraft = base + '/tasks/' + (draft?.taskId ?? '') + '/draft';
    const stale = importPreviewSchema.parse((await admin.upload(target, folder())).body);
    await admin.call('PUT', privateDraft, { reasoning: 'Keep this edit' });
    expect((await admin.upload(target + '&confirm=' + stale.token, folder())).status).toBe(409);
    expect((await admin.call('GET', privateDraft)).body).toMatchObject({
      content: { reasoning: 'Keep this edit' },
    });
    const archived = await admin.call(
      'POST',
      base + '/items/task/' + (draft?.taskId ?? '') + '/archive',
    );
    expect(archived.status).toBe(201);
    const conflict = folder();
    for (const [name, text] of Object.entries(files))
      conflict.append('files', new Blob([text.replace('SUM-01', 'NEW')]), 'NEW/' + name);
    expect(await admin.upload(target, conflict)).toMatchObject({
      status: 422,
      body: {
        problems: [
          {
            file: 'SUM-01/task.yaml',
            field: 'key',
            message: 'This key belongs to an archived task. Restore it or choose another key.',
          },
        ],
      },
    });
    expect((await list()).some((task) => task.key === 'NEW')).toBe(false);
    expect((await admin.call('GET', privateDraft)).body).toMatchObject({
      content: { reasoning: 'Keep this edit' },
    });
    symlinkSync(root, join(root, 'link'));
    expect((await admin.call('POST', serverFolder)).status).toBe(422);
  } finally {
    await app.close();
    await platform.stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('one folder ignores legacy agent names and reports invalid limits, network, duplicates and patterns together', async () => {
  const grading = await startGradingService();
  const platform = await Platform.start({ GRADING_URL: grading.url });
  const { app, origin } = await platform.startApi();
  try {
    const admin = new Visitor(origin);
    await usePasswordLink(admin, await platform.setUp(), newPassword());
    const project = await sampleProject(admin);
    const path = '/api/projects/' + project + '/task-imports?taskSetId=' + project;
    const malformed = new FormData();
    const invalid =
      manifest.slice(0, manifest.indexOf('network:')) +
      `network: internet
limits: 2
checks: Total
criteria:
  - { id: sum, text: The total is correct }
`;
    malformed.append('files', new Blob([invalid]), 'SUM-01/task.yaml');
    malformed.append('files', new Blob(['Add.']), 'SUM-01/prompt.md');
    malformed.append('files', new Blob(['42']), 'SUM-01/solution/answer.md');
    const rejected = await admin.upload(path, malformed);
    expect(rejected.status).toBe(422);
    const errors = z
      .object({ problems: z.array(z.object({ field: z.string() })) })
      .parse(rejected.body);
    expect(errors.problems.map((p) => p.field).sort()).toEqual(['checks', 'limits', 'network']);
    const bad = new FormData();
    const yaml =
      manifest.replace('minutes: 1', 'minutes: ten').replace('no_internet', 'limited') +
      '  - { name: Total, type: final_answer_matches, pattern: "(" }\n';
    bad.append('files', new Blob([yaml]), 'SUM-01/task.yaml');
    bad.append('files', new Blob(['Add.']), 'SUM-01/prompt.md');
    bad.append('files', new Blob(['42']), 'SUM-01/solution/answer.md');
    const result = await admin.upload(path, bad);
    expect(result.status).toBe(422);
    const { problems } = z
      .object({ problems: z.array(z.object({ field: z.string(), message: z.string() })) })
      .parse(result.body);
    expect(problems.map((p) => p.field).sort()).toEqual([
      'allowedDomains',
      'checks.1.pattern',
      'checks.name',
      'limits.minutes',
    ]);
  } finally {
    await app.close();
    await platform.stop();
    await grading.stop();
  }
}, 120000);

test('Excel exports the current author’s draft, never another author’s private work', async () => {
  const password = newPassword();
  const platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: password });
  const { app, origin } = await platform.startApi();
  try {
    const admin = new Visitor(origin);
    await usePasswordLink(admin, await platform.setUp(), newPassword());
    const project = await sampleProject(admin);
    const base = '/api/projects/' + project;
    const set = await admin.call('POST', base + '/task-sets', { name: 'Workbooks' });
    const { id: taskSetId } = z.object({ id: z.guid() }).parse(set.body);
    const url = origin + base + '/task-imports/workbook?taskSetId=' + taskSetId;
    const author = new Visitor(origin);
    await author.signIn('author@test.example', password);
    const reviewer = new Visitor(origin);
    await reviewer.signIn('reviewer@test.example', password);
    const download = (visitor: Visitor) => fetch(url, { headers: { cookie: visitor.cookie } });
    expect((await download(reviewer)).status).toBe(403);
    const target = base + '/task-imports?taskSetId=' + taskSetId;
    const { token } = importPreviewSchema.parse((await admin.upload(target, folder())).body);
    const [draft] = privateDraftSchema
      .array()
      .parse((await admin.upload(target + '&confirm=' + token, folder())).body);
    if (!draft) throw new Error('Missing imported draft');
    const task = base + '/tasks/' + draft.taskId;
    const mine = await download(author);
    expect(mine.status).toBe(200);
    expect((await readExcel(await mine.arrayBuffer()))[0]?.data).toHaveLength(1);
    expect(
      (await admin.call('POST', task + '/versions', { note: 'Initial', basedOnVersionId: null }))
        .status,
    ).toBe(201);
    const body = {
      ...draft.content,
      steps: [
        {
          prompt: '=1+2',
          checks: [
            { name: 'Reply', type: 'final_answer_equals', expected: '003' },
            { name: 'No changes', type: 'only_changed', paths: [] },
          ],
          answer: { finalAnswer: '003' },
        },
        {
          prompt: 'Keep this private',
          session: 2,
          resetWorkspace: true,
          required: true,
          stopOnFailure: true,
          weight: 3,
          limits: { steps: 1, minutes: 1, tokens: 500 },
          files: [{ path: 'input.txt', content: '  04\n' }],
          criteria: [
            {
              id: 'sum',
              text: 'Totals are right',
              weight: 2,
              required: true,
              passExample: 'Yes',
              failExample: 'No',
            },
          ],
          scoring: { rule: 'weighted', passMark: 85, rubricWeight: 1 },
          passMark: 90,
          answer: {
            finalAnswer: '42',
            files: [{ path: 'result.txt', content: '42' }],
            removedFiles: ['scratch'],
            goodReplies: ['42'],
            badReplies: ['41'],
          },
        },
      ],
      overallPassMark: 80,
      taskWeight: 2,
      startingFiles: [{ path: 'scratch', content: 'old' }],
      checks: [
        { type: 'file_json_equals', name: 'Amount', path: 'result.txt', pointer: '', expected: 42 },
        { type: 'file_content_equals', name: 'Empty file', path: 'empty.txt', expected: '' },
        { type: 'final_answer_equals', name: 'Empty reply', expected: '' },
      ],
      answer: {
        files: [
          { path: 'result.txt', content: '42' },
          { path: 'empty.txt', content: '' },
        ],
      },
    };
    expect((await admin.call('PUT', task + '/draft', body)).status).toBe(200);
    const shared = await readExcel(await (await download(author)).arrayBuffer());
    expect(shared[1]?.data[1]).toContain(files['prompt.md']);
    expect(shared[1]?.data).toHaveLength(2);
    const response = await download(admin);
    expect(response.headers.get('content-type')).toContain('spreadsheetml.sheet');
    const sheets = await readExcel(await response.arrayBuffer(), { trim: false });
    expect(sheets.map(({ sheet }) => sheet)).toEqual(['Tasks', 'Steps', 'Checks', 'Criteria']);
    expect(sheets[1]?.data[1]).toContain('=1+2');
    expect(sheets[1]?.data[2]).toContain('Keep this private');
    expect(sheets[2]?.data.slice(1).map((r) => r.slice(0, 2))).toEqual([
      ['SUM-01', null],
      ['SUM-01', null],
      ['SUM-01', null],
      ['SUM-01', 1],
      ['SUM-01', 1],
    ]);
    expect(sheets[3]?.data[1]).toContain('Totals are right');

    const steps = sheets[1]?.data;
    const first = steps?.[1];
    if (!steps || !first) throw new Error('Missing step row');
    const prompt = steps[0]?.indexOf('Prompt') ?? -1;
    first[prompt] = 'Reply with three digits';
    steps.splice(1, 2, ...steps.slice(1).reverse());
    async function uploadBook() {
      const form = new FormData();
      const data = await writeExcel(sheets).toArrayBuffer();
      form.append('file', new Blob([data]), 'changes.xlsx');
      return form;
    }
    const preview = await admin.upload(target, await uploadBook());
    expect(preview).toMatchObject({
      status: 201,
      body: { items: [{ action: 'update', key: 'SUM-01', hasDraft: true }] },
    });
    expect((await admin.call('GET', task + '/draft')).body).toMatchObject({ content: body });
    const updates = importPreviewSchema.parse(preview.body);
    const confirm = target + '&confirm=' + updates.token;
    expect((await author.upload(confirm, await uploadBook())).status).toBe(409);
    const applied = await admin.upload(confirm, await uploadBook());
    expect(applied).toMatchObject({
      status: 201,
      body: [
        {
          taskId: draft.taskId,
          source: 'imported',
          content: {
            ...body,
            steps: [{ ...body.steps[0], prompt: 'Reply with three digits' }, body.steps[1]],
          },
        },
      ],
    });
    expect((await admin.call('GET', task + '/versions')).body).toHaveLength(1);
    expect((await admin.call('GET', base + '/task-sets/' + taskSetId + '/versions')).body).toEqual(
      [],
    );
    expect((await author.call('GET', task + '/draft')).status).toBe(404);
    const original: Row = first;
    original[prompt] = { formula: '1+2', value: 3 };
    expect(await admin.upload(target, await uploadBook())).toMatchObject({ status: 422 });
    original[prompt] = 'Reply with three digits';
    first[1] = 2;
    expect(await admin.upload(target, await uploadBook())).toMatchObject({ status: 422 });
    first[1] = 1;
    const second = steps[1];
    if (!second) throw new Error('Missing second step');
    second[steps[0]?.indexOf('Session') ?? -1] = 3;
    expect(await admin.upload(target, await uploadBook())).toMatchObject({
      status: 422,
      body: { problems: [{ file: 'Steps row 2', field: 'session' }] },
    });
  } finally {
    await app.close();
    await platform.stop();
  }
});
