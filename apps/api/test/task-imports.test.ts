import { startGradingService } from './services.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from 'vitest';
import { z } from 'zod';
import { newPassword, sampleProject, Platform, usePasswordLink, Visitor } from './platform.js';
import { privateDraftSchema } from '../src/tasks/task.schema.js';

const manifest = `key: SUM-01
name: Add three amounts
agent: File analyst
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
function zip(extra: string) {
  const data = execFileSync(
    'python3',
    [
      '-c',
      `import json,sys,zipfile,io
out=io.BytesIO()
with zipfile.ZipFile(out,"w",zipfile.ZIP_DEFLATED) as z:
 for name,text in json.load(sys.stdin).items(): z.writestr("SUM-01/"+name,text)
 ${extra}
sys.stdout.buffer.write(out.getvalue())`,
    ],
    { input: JSON.stringify(files) },
  );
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
    const broken = folder();
    broken.append(
      'files',
      new Blob([manifest.replace('SUM-01', 'BAD').replace('minutes: 1', 'minutes: ten')]),
      'BAD/task.yaml',
    );
    expect(await admin.upload(path, broken)).toMatchObject({
      status: 422,
      body: { problems: [{ file: 'BAD/prompt.md' }, { field: 'limits.minutes' }] },
    });
    for (const extra of [
      'z.writestr("../escape","x")',
      'z.writestr("SUM-01/files/huge","x"*11000000)',
      'info=zipfile.ZipInfo("SUM-01/link"); info.external_attr=0o120777<<16; z.writestr(info,"target")',
    ]) {
      expect((await admin.upload(path, zip(extra))).status).toBe(422);
    }
    expect((await admin.call('GET', base + '/tasks')).body).toHaveLength(1);
    const draft = privateDraftSchema.array().parse((await admin.upload(path, folder())).body)[0];
    const versions = base + '/tasks/' + (draft?.taskId ?? '') + '/versions';
    const saved = await admin.call('POST', versions, {
      note: 'First version',
      basedOnVersionId: null,
    });
    const { versionId } = z.object({ versionId: z.string() }).parse(saved.body);
    expect(await admin.upload(path, zip(''))).toMatchObject({
      body: [{ taskId: draft?.taskId, basedOnVersionId: versionId }],
    });
    mkdirSync(join(root, 'SUM-01/solution'), { recursive: true });
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(root, 'SUM-01', name), text);
    expect(await admin.call('POST', path + '/shipped')).toMatchObject({
      body: [{ source: 'shipped', basedOnVersionId: versionId }],
    });
    expect((await admin.call('GET', versions)).body).toHaveLength(1);
    symlinkSync(root, join(root, 'link'));
    expect((await admin.call('POST', path + '/shipped')).status).toBe(422);
  } finally {
    await app.close();
    await platform.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('one folder reports the unknown agent, invalid limits, network, duplicates and patterns together', async () => {
  const grading = await startGradingService();
  const platform = await Platform.start({ GRADING_URL: grading.url });
  const { app, origin } = await platform.startApi();
  try {
    const admin = new Visitor(origin);
    await usePasswordLink(admin, await platform.setUp(), newPassword());
    const path = '/api/projects/' + (await sampleProject(admin)) + '/task-imports';
    const bad = new FormData();
    const yaml =
      manifest
        .replace('File analyst', 'Nobody')
        .replace('minutes: 1', 'minutes: ten')
        .replace('no_internet', 'limited') +
      '  - { name: Total, type: final_answer_matches, pattern: "(" }\n';
    bad.append('files', new Blob([yaml]), 'SUM-01/task.yaml');
    bad.append('files', new Blob(['Add.']), 'SUM-01/prompt.md');
    const result = await admin.upload(path, bad);
    expect(result.status).toBe(422);
    const { problems } = z
      .object({ problems: z.array(z.object({ field: z.string(), message: z.string() })) })
      .parse(result.body);
    expect(problems.map((p) => p.field).sort()).toEqual([
      'agent',
      'allowedDomains',
      'checks.1.pattern',
      'checks.name',
      'limits.minutes',
    ]);
    expect(problems.find((p) => p.field === 'agent')?.message).toBe('Unknown agent “Nobody”.');
  } finally {
    await app.close();
    await platform.stop();
    await grading.stop();
  }
}, 120000);
