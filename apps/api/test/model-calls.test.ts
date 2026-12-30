import { newPassword, runConfigName, versionsToRun } from './platform.js';
import { modelSchema } from '../src/models/models.schema.js';
import { modelConfigVersionSchema } from '../src/configs/config.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { validitySchema } from '../src/experiments/validity.schema.js';
import { parseTraceEvent } from '@goblet/contracts';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import { lastAttempt } from './trial-answers.js';
import { WholePlatform } from './whole-platform.js';

let platform: WholePlatform;

beforeAll(async () => {
  platform = await WholePlatform.start({ RETRY_WAIT_SECONDS: '0.1', SECRETS_KEY: newPassword() });
});

afterAll(async () => {
  try {
    await platform.waitUntilClean();
  } finally {
    await platform.stop();
  }
});

async function savedModel(name: string) {
  const address = '/api/projects/' + platform.project + '/model-configs';
  const model = modelConfigVersionSchema
    .array()
    .parse((await platform.admin.call('GET', address)).body)
    .find((config) => config.name === name);
  if (!model) throw new Error('Missing ' + name);
  return model;
}

/** Saves a model config on a version of a model entry that was just made. */
async function pinModel(name: string, version: unknown) {
  const address = '/api/projects/' + platform.project + '/model-configs';
  const { status } = await platform.admin.call('POST', address, {
    name,
    modelEntryVersionId: z.object({ id: z.guid() }).parse(version).id,
    reason: 'Pin this version',
  });
  expect(status).toBe(201);
}

/** The row each model call in a trial's traces should have. */
function callsInTraces({ attempts }: TrialAnswer) {
  return attempts.flatMap(({ number, trace }) =>
    trace.flatMap((entry, index) => {
      const event = parseTraceEvent(entry);
      if (event.type !== 'model_call') return [];
      return {
        attempt: number,
        position: index + 1,
        purpose: 'agent',
        modelAskedFor: event.settings_sent.model,
        realModel: event.real_model,
        inputTokens: event.input_tokens,
        outputTokens: event.output_tokens,
        costUsd: event.cost_usd,
        durationMs: event.duration_ms,
        rateLimitWaitMs: event.rate_limit_wait_ms,
        retries: event.retries,
        ending: event.ending,
      };
    }),
  );
}

/** The settings evidence of an experiment, which is given once all of it has ended. */
async function readAppliedSettings(address: string) {
  const read = async () =>
    validitySchema.parse((await platform.admin.call('GET', address + '/validity')).body).settings;
  await expect.poll(read, { timeout: 60_000, interval: 500 }).not.toBeNull();
  return read();
}

test('a trial gives the number, the tokens and the cost of its model calls', async () => {
  const trial = await platform.runTrial('Priced calls');

  const totals = { modelCalls: 2, inputTokens: 2_100, outputTokens: 30, costUsd: 0.3 };
  expect(trial).toMatchObject({ result: 'passed', totals });
  expect(lastAttempt(trial)).toMatchObject({ totals });
});

test('one call with no reported cost makes the cost of the trial unknown', async () => {
  const trial = await platform.runTrial('Missing price');

  expect(trial).toMatchObject({
    result: 'passed',
    totals: { modelCalls: 2, inputTokens: 2_100, outputTokens: 30, costUsd: null },
  });
});

test('a call refused over a budget used nothing, so it hides no total', async () => {
  const trial = await platform.runTrial('Overspend');

  expect(trial).toMatchObject({
    result: 'failed_out_of_budget',
    totals: { modelCalls: 2, inputTokens: 1_000, outputTokens: 1_000_000 },
  });
});

test('a trial that was tried again keeps the calls of every attempt, each with its own', async () => {
  const trial = await platform.runTrial('Stop from inside');
  const budget = projectBudgetSchema.parse(
    (await platform.admin.call('GET', '/api/projects/' + platform.project + '/budget')).body,
  );
  expect(
    budget.byPurpose.find((p) => p.purpose === 'retries')?.unknownPriceCalls,
  ).toBeGreaterThanOrEqual(3);

  expect(trial).toMatchObject({
    result: 'not_scored_container_fault',
    totals: { modelCalls: 4, inputTokens: 4_000, outputTokens: 120, costUsd: null },
  });
  const totals = { modelCalls: 1, inputTokens: 1_000, outputTokens: 30, costUsd: null };
  expect(trial.attempts).toMatchObject(
    [1, 2, 3, 4].map((number) => ({ number, state: 'fault', totals })),
  );
});

// No route shows these rows one by one: see Test seams in docs/agents/workflow.md.
test('each model call has one row, with the figures of its trace event', async () => {
  const names = ['Priced calls', 'Rate limit', 'Provider outage', 'Overspend', 'Context limit'];
  const trials = await Promise.all(names.map((name) => platform.runTrial(name)));

  for (const trial of trials) {
    const calls = callsInTraces(trial);
    expect(calls, trial.task.name).not.toHaveLength(0);
    expect(await platform.readModelCallRows(trial.id), trial.task.name).toEqual(calls);
  }
});

import { projectBudgetSchema } from '../src/experiments/options.schema.js';
import { z } from 'zod';
test('known pilot spend counts, missing prices stay visible, one alert is mailed and new calls stop', async () => {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const read = async () =>
    projectBudgetSchema.parse((await admin.call('GET', root + '/budget')).body);
  const set = (amountUsd: number | null) => admin.call('PUT', root + '/budget', { amountUsd });
  const before = await read();
  await platform.runTrial('Priced calls');
  await platform.runTrial('Missing price');
  const after = await read();
  expect(after.unknownPriceCalls).toBeGreaterThan(before.unknownPriceCalls);
  expect(after.spentUsd - before.spentUsd).toBeGreaterThanOrEqual(0.29);
  expect(after.byPurpose.find((p) => p.purpose === 'pilot_run')?.spentUsd).toBeGreaterThanOrEqual(
    0.3,
  );
  expect(after.byPurpose.map((p) => p.purpose)).toEqual(
    expect.arrayContaining([
      'agent',
      'retries',
      'judge',
      'web_draft',
      'model_test',
      'chat',
      'api_call',
    ]),
  );
  try {
    await set(after.spentUsd * 1.1);
    await set(after.spentUsd);
    const alerts = z
      .array(z.object({ kind: z.string() }))
      .parse((await admin.call('GET', '/api/emails')).body);
    expect(alerts.filter((e) => e.kind === 'budget_alert')).toHaveLength(1);
    const trial = await versionsToRun(admin, project);
    expect((await admin.call('POST', root + '/trials', trial)).status).toBe(409);
    const { modelEntryId } = await savedModel('House model');
    const model = '/api/model-entries/' + modelEntryId;
    expect(
      (await admin.call('POST', model + '/capability-tests', { projectId: project })).status,
    ).toBe(409);
    expect(
      (
        await admin.call('POST', model + '/web-drafts', {
          projectId: project,
          pages: ['https://example.com/'],
        })
      ).status,
    ).toBe(409);
  } finally {
    await set(null);
  }
});

test('redeploying the baseline preserves model calls and their trace evidence', async () => {
  // The trace of the first holds characters that PostgreSQL cannot take out of JSON as text.
  const trials = [await platform.runTrial('Odd text'), await platform.runTrial('Priced calls')];

  expect(
    await platform.compose(
      'run',
      '--rm',
      '--no-deps',
      'migrate',
      'node_modules/.bin/prisma',
      'migrate',
      'deploy',
    ),
  ).toContain('No pending migrations to apply.');

  for (const trial of trials) {
    expect(await platform.readTrial(trial.id)).toEqual(trial);
    expect(await platform.readModelCallRows(trial.id)).toEqual(callsInTraces(trial));
  }
});

test('trial calls after a gateway restart use the saved link and versioned effort parameter, and flag a changed real model', async () => {
  const { admin, project } = platform;
  const address = '/api/projects/' + project;
  const config = await savedModel('House model');
  const path = '/api/model-entries/' + config.modelEntryId;
  const read = async () => modelSchema.parse((await admin.call('GET', path)).body);
  const current = (await read()).currentVersion;
  const content = current.content;
  content.realModel = 'gpt-6-luna';
  const effort = content.capabilities.settings.thinking_effort;
  if (!effort) throw new Error('No thinking setting');
  effort.param = 'effort_level';
  expect(
    (
      await admin.call('POST', path + '/versions', {
        reason: 'Check the provider parameter',
        content,
        baseVersionId: current.id,
      })
    ).status,
  ).toBe(201);
  const { currentVersion } = await read();
  expect(
    (
      await admin.call('POST', address + '/model-configs', {
        name: 'High effort',
        modelEntryVersionId: currentVersion.id,
        settings: { thinkingEffort: 'high' },
        reason: 'Use high effort',
      })
    ).status,
  ).toBe(201);

  // An ordinary proxy that only accepts the new spelling and passes the request to the canned model.
  await platform.compose(
    'exec',
    '-d',
    'canned-model',
    'node',
    '--eval',
    `
 const http=require('node:http');
 http.createServer(async(req,res)=>{
 const chunks=[];
 for await(const part of req)chunks.push(part);
 const body=Buffer.concat(chunks);
 const data=JSON.parse(body);
 if(data.effort_level!=='high'||data.reasoning_effort||!req.headers.authorization){res.writeHead(400).end('{}');return}
 const upstream=http.request('http://127.0.0.1:3000'+req.url,{method:'POST',headers:req.headers},answer=>{
 res.writeHead(answer.statusCode,answer.headers);answer.pipe(res);
 });
 upstream.end(body);
 }).listen(3003);
 `,
  );
  const change = { address: 'http://canned-model:3003/v1', key: newPassword() };
  const running = await platform.startTrial('Rate limit');
  await platform.waitForTrial(
    running,
    (t) => t.state === 'running' && t.attempts[0]?.trace.length !== 0 && !!t.attempts.length,
  );
  expect((await admin.call('PUT', '/api/proxy-link', change)).status).toBe(409);
  expect((await admin.call('PUT', '/api/proxy-link', { ...change, confirmed: true })).status).toBe(
    200,
  );
  await platform.waitForEnd(running);
  await platform.waitUntilClean();
  await platform.compose('restart', 'gateway');
  await platform.compose('up', '--no-deps', '--wait', 'gateway');
  const trial = await platform.runTrial('Priced calls', ['High effort', 'Fewer steps']);
  expect(trial.result).toBe('passed');
  expect(trial.modelEntryVersion?.realModel).toBe('gpt-6-luna');
  const updated = await read();
  expect(updated.warning).toContain('canned-1201');
  expect(updated.currentVersion.savedById).toBeNull();
  expect(updated.currentVersion.content.realModel).toBe('canned-1201');
  expect(
    (
      await admin.call('PUT', '/api/proxy-link', {
        address: 'http://canned-model:3000/v1',
        key: newPassword(),
      })
    ).status,
  ).toBe(200);
});

test('a call issued with a different output limit is recorded, excluded from scoring and never retried', async () => {
  // Change one setting in transit on control. The real gateway applies and records it as usual.
  await platform.compose(
    'exec',
    '-d',
    'canned-model',
    'node',
    '--eval',
    `
 const http=require('node:http');
 http.createServer(async (req,res)=>{
   const chunks=[];
   for await(const part of req)chunks.push(part);
   const method=req.method;
   let body;
   if(method==='POST'){
     const terms=JSON.parse(Buffer.concat(chunks));
     if(terms.settings.model==='gpt-6-luna')terms.settings.max_output_tokens=333;
     body=JSON.stringify(terms);
   }
   const answer=await fetch('http://gateway-control:3001'+req.url,{method,body,headers:{'content-type':'application/json'}});
   res.writeHead(answer.status,{'content-type':'application/json'}).end(await answer.text());
 }).listen(3002);
 `,
  );
  await platform.restart({ TEST_CONTROL_URL: 'http://canned-model:3002' });
  const draft = await makeDraft(platform.admin, platform.project, { main: ['Order total'] });
  expect((await platform.admin.call('POST', draft + '/start')).status).toBe(202);
  const ids = experimentTrialsSchema.parse(
    (await platform.admin.call('GET', draft + '/trials')).body,
  );
  const trials = await Promise.all(ids.map((item) => platform.waitForEnd(item.id)));
  const trial = trials.find((row) => row.config.name === runConfigName('House config'));
  expect(trial?.attempts).toHaveLength(1);
  expect(trial?.attempts[0]?.trace.find((event) => event.type === 'model_call')).toMatchObject({
    settings_sent: { max_output_tokens: 333 },
  });
  expect(trial?.result).toBe('not_scored_settings_mismatch');
  expect(trial?.attempts[0]?.reason).toBe('The recorded maxOutputTokens differs from the config.');
  expect(trial?.checkResults).toEqual([]);
  expect((await readExperiment(platform.admin, draft)).lock?.trials).toMatchObject({
    finished: 1,
    notScored: 1,
  });
  const settings = await readAppliedSettings(draft);
  expect(settings).toMatchObject({ scored: 1, matching: 1, modelUnchecked: 0, withoutEvidence: 0 });
  expect(settings?.configs[0]?.settings).toContainEqual({
    setting: 'max_output_tokens',
    requested: null,
    applied: [{ value: 333, trials: 1, matches: false }],
  });
  const [house, second] = settings?.configs ?? [];
  expect(house?.differing).toMatchObject([
    { trialId: trial?.id, taskName: 'Order total', index: 1, scored: false },
  ]);
  // An earlier test can have changed the real model of its entry, which then differs too.
  expect(house?.differing[0]?.settings).toContain('max_output_tokens');
  expect(second?.differing).toEqual([]);
});

test('a served model that nothing can be compared with is counted, never taken for a match', async () => {
  const { admin, project } = platform;
  const path = '/api/model-entries/' + (await savedModel('Second model')).modelEntryId;
  const { currentVersion } = modelSchema.parse((await admin.call('GET', path)).body);
  const forgotten = await admin.call('POST', path + '/versions', {
    reason: 'The real model is not known',
    content: { ...currentVersion.content, realModel: null },
    baseVersionId: currentVersion.id,
  });
  expect(forgotten.status).toBe(201);
  const name = 'Unknown real model';
  await pinModel(name, forgotten.body);
  const draft = await makeDraft(admin, project, {
    baseline: [name, 'House harness'],
    compared: ['House config'],
    main: ['Priced calls'],
  });
  expect((await admin.call('POST', draft + '/start')).status).toBe(202);
  const ids = experimentTrialsSchema.parse((await admin.call('GET', draft + '/trials')).body);
  await Promise.all(ids.map((item) => platform.waitForEnd(item.id)));
  const settings = await readAppliedSettings(draft);
  const unchecked = settings?.configs.filter(({ settings }) =>
    settings.some(({ applied }) => applied.some(({ matches }) => matches === null)),
  );
  expect(settings?.modelUnchecked).toBe(unchecked?.length);
  expect(settings?.configs[0]?.settings).toContainEqual({
    setting: 'model',
    requested: 'mistral-5-nano',
    applied: [{ value: 'canned-1201', trials: 1, matches: null }],
  });
});

test('a standalone trial without proxy prices uses the price pinned to its model entry', async () => {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const path = '/api/model-entries/' + (await savedModel('House model')).modelEntryId;
  const { currentVersion } = modelSchema.parse((await admin.call('GET', path)).body);
  const edit = await admin.call('POST', path + '/versions', {
    baseVersionId: currentVersion.id,
    reason: 'Known prices for standalone calls',
    content: {
      ...currentVersion.content,
      inputPricePerMillion: 1,
      outputPricePerMillion: 5,
      priceDate: '2026-01-01',
    },
  });
  expect(edit.status).toBe(201);
  await pinModel('Known prices', edit.body);
  const budget = async () =>
    projectBudgetSchema.parse((await admin.call('GET', root + '/budget')).body);
  const before = await budget();
  const trial = await platform.runTrial('Missing price', ['Known prices', 'Script tools']);
  const after = await budget();
  expect(after.unknownPriceCalls).toBe(before.unknownPriceCalls);
  expect(after.spentUsd - before.spentUsd).toBeCloseTo(0.10115, 7);
  expect(trial.totals.costUsd).toBeCloseTo(0.10115, 7);
});
