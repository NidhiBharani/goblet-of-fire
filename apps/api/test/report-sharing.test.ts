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
  expect((await platform.admin.call('PUT', report, text)).status).toBe(200);
  const first = (await platform.admin.call('POST', report + '/publish')).body;
  await platform.admin.call('PUT', report, { ...text, notes: 'Updated' });
  expect((await platform.admin.call('POST', report + '/publish')).body).toMatchObject({
    number: 2,
    notes: 'Updated',
  });
  const toAccountId = z
    .object({ account: z.object({ id: z.string() }) })
    .parse((await platform.engineer.call('GET', '/api/session')).body).account.id;
  const share = {
    type: 'report',
    id: address.split('/').at(-1),
    toAccountId,
    message: 'Read the first version',
    'awaiting-diagnosis': 'left-out',
  };
  const shares = '/api/projects/' + platform.project + '/shares';
  expect((await platform.admin.call('POST', shares, { ...share, version: 3 })).status).toBe(404);
  const role = z.object({ id: z.guid() }).parse(
    (
      await platform.admin.call('POST', '/api/roles', {
        name: 'Other reports',
        grants: { 'experiment.view': 'not-own', 'report.edit': 'not-own' },
      })
    ).body,
  );
  const person = '/api/projects/' + platform.project + '/people/' + toAccountId;
  const choose = (on: boolean) =>
    platform.engineer.call('PUT', '/api/account/emails', [{ kind: 'shared_page', on }]);
  try {
    expect((await platform.admin.call('PUT', person, { roles: [role.id] })).status).toBe(204);
    expect((await platform.engineer.call('GET', report)).body).toMatchObject({
      state: 'draft',
      latestVersion: 2,
    });
    expect((await platform.engineer.call('GET', report + '/versions/1')).body).toEqual(first);
    const files =
      '/api/projects/' + platform.project + '/trials/' + (chosenTrialIds[0] ?? '') + '/files';
    expect((await platform.engineer.call('GET', files)).status).toBe(200);
    for (const scope of ['own', 'not-own']) {
      await platform.admin.call('PUT', '/api/roles/' + role.id, {
        name: 'Other reports',
        grants: { 'experiment.view': 'yes', 'report.decide': scope },
      });
      const pending = dashboardSchema.parse(
        (await platform.engineer.call('GET', dashboard)).body,
      ).pendingActions;
      expect(pending.some((a) => a.kind === 'decision')).toBe(scope === 'not-own');
    }
    expect((await choose(false)).status).toBe(200);
    expect((await platform.admin.call('POST', shares, { ...share, version: 1 })).status).toBe(422);
    expect((await choose(true)).status).toBe(200);
    expect((await platform.admin.call('POST', shares, { ...share, version: 1 })).status).toBe(202);
  } finally {
    await choose(true);
    await platform.admin.call('PUT', person, { roles: ['engineer'] });
    await platform.admin.call('DELETE', '/api/roles/' + role.id);
  }
});
