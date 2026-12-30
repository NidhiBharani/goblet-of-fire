import { dashboardSchema } from '../src/reports/dashboard.schema.js';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { platform, start, waitForResults } from './result-fixture.js';

test('sharing respects report versions, role scope and email choices', async () => {
  const dashboard = '/api/projects/' + platform.project + '/dashboard';
  const address = await start({
    main: ['Recall 01, second model only'],
    compared: ['Second model', 'Second build'],
  });
  await waitForResults(address);
  const get = async (path: string) => (await platform.admin.call('GET', path)).body;
  const report = address + '/report';
  const chosenTrialIds = experimentTrialsSchema
    .parse(await get(address + '/trials'))
    .slice(0, 2)
    .map((t) => t.id);
  const text = {
    recommendation: 'Use the second model',
    conclusion: 'More tasks passed.',
    notes: 'Check diagnosis.',
    chosenTrialIds,
  };
  await platform.admin.ok(200, 'PUT', report, text);
  const first = (await platform.admin.call('POST', report + '/publish')).body;
  await platform.admin.call('PUT', report, { ...text, notes: 'Updated' });
  expect((await platform.admin.call('POST', report + '/publish')).body).toMatchObject({
    number: 2,
    notes: 'Updated',
  });
  const toAccountId = z
    .object({ account: z.object({ id: z.string() }) })
    .parse(await platform.engineer.read('GET', '/api/session')).account.id;
  const share = {
    type: 'report',
    id: address.split('/').at(-1),
    toAccountId,
    message: 'Read the first version',
    'awaiting-diagnosis': 'left-out',
  };
  const shares = '/api/projects/' + platform.project + '/shares';
  await platform.admin.ok(404, 'POST', shares, { ...share, version: 3 });
  const role = z.object({ id: z.guid() }).parse(
    await platform.admin.read('POST', '/api/roles', {
      name: 'Other reports',
      grants: { 'experiment.view': 'not-own', 'report.edit': 'not-own' },
    }),
  );
  const person = '/api/projects/' + platform.project + '/people/' + toAccountId;
  const choose = (on: boolean) =>
    platform.engineer.call('PUT', '/api/account/emails', [{ kind: 'shared_page', on }]);
  try {
    await platform.admin.ok(204, 'PUT', person, { roles: [role.id] });
    expect((await platform.engineer.call('GET', report)).body).toMatchObject({
      state: 'draft',
      latestVersion: 2,
    });
    expect((await platform.engineer.call('GET', report + '/versions/1')).body).toEqual(first);
    const files =
      '/api/projects/' + platform.project + '/trials/' + (chosenTrialIds[0] ?? '') + '/files';
    await platform.engineer.ok(200, 'GET', files);
    for (const scope of ['own', 'not-own']) {
      await platform.admin.call('PUT', '/api/roles/' + role.id, {
        name: 'Other reports',
        grants: { 'experiment.view': 'yes', 'report.decide': scope },
      });
      const pending = dashboardSchema.parse(
        await platform.engineer.read('GET', dashboard),
      ).pendingActions;
      expect(pending.some((a) => a.kind === 'decision')).toBe(scope === 'not-own');
    }
    expect((await choose(false)).status).toBe(200);
    await platform.admin.ok(422, 'POST', shares, { ...share, version: 1 });
    expect((await choose(true)).status).toBe(200);
    await platform.admin.ok(202, 'POST', shares, { ...share, version: 1 });
  } finally {
    await choose(true);
    await platform.admin.call('PUT', person, { roles: ['engineer'] });
    await platform.admin.call('DELETE', '/api/roles/' + role.id);
  }
});
