import { startGradingService } from './services.js';
import { crc32, deflateRawSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from 'vitest';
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
test('folder, archive and shipped tasks use one atomic import and keep prior versions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'goblet-import-'));
  const platform = await Platform.start({ TASKS_FOLDER: root });
  const { app, origin } = await platform.startApi();
  try {
    const admin = new Visitor(origin);
    await usePasswordLink(admin, await platform.setUp(), newPassword());
    const project =
      z
        .object({ projects: z.array(z.object({ id: z.string() })) })
        .parse((await admin.call('GET', '/api/session')).body).projects[0]?.id ?? '';
    const base = '/api/projects/' + project;
    const path = base + '/task-imports';
    const other = await admin.call('POST', base + '/task-sets', { name: 'Arithmetic' });
    const { id: taskSetId } = z.object({ id: z.guid() }).parse(other.body);
    const target = path + '?taskSetId=' + taskSetId;
    const agents = await admin.call('GET', base + '/agents');
    const preview = await admin.upload(target, folder());
    expect(preview.body).toMatchObject({
      taskSetId,
      items: [{ action: 'create', key: 'SUM-01', name: 'Add three amounts' }],
    });
    expect((await admin.call('GET', base + '/tasks')).body).toHaveLength(1);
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
      body: { problems: [{ file: 'BAD/prompt.md' }, { field: 'limits.minutes' }] },
    });
    for (const extra of [
      { name: '../escape', text: 'x' },
      { name: 'SUM-01/files/huge', text: 'x'.repeat(11_000_000) },
      { name: 'SUM-01/link', link: true, text: 'target' },
    ]) {
      expect((await admin.upload(target, zip(extra))).status).toBe(422);
    }
    expect((await admin.call('GET', base + '/tasks')).body).toHaveLength(1);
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
    const samples = path + '/shipped?taskSetId=' + taskSetId;
    const repeat = importPreviewSchema.parse((await admin.call('POST', samples)).body);
    expect(repeat.items).toMatchObject([
      { action: 'update', taskId: draft?.taskId, hasDraft: true },
    ]);
    expect(await admin.call('POST', samples + '&confirm=' + repeat.token)).toMatchObject({
      body: [{ source: 'shipped', basedOnVersionId: versionId }],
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
    expect((await admin.call('POST', samples)).status).toBe(422);
  } finally {
    await app.close();
    await platform.stop();
    rmSync(root, { recursive: true, force: true });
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
