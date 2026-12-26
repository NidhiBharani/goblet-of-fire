import { afterEach, beforeEach, expect, test } from 'vitest';
import { platformKey, TestGateway } from './gateway.js';

let gateway: TestGateway;

beforeEach(async () => {
  gateway = await TestGateway.start();
});

afterEach(async () => {
  await gateway.close();
});

test('passes a call with an issued token to the proxy link, with the platform key', async () => {
  const attempt = await gateway.issue();

  const answer = await attempt.askAndRead('default');

  expect(answer).toMatchObject({
    status: 200,
    body: { choices: [{ message: { content: 'The total is 42.' }, finish_reason: 'stop' }] },
  });
  expect(gateway.tries).toMatchObject([{ headers: { authorization: `Bearer ${platformKey}` } }]);
});

const invalidToken = {
  status: 401,
  body: { error: { type: 'authentication_error', code: 'invalid_trial_token' } },
};

const question = JSON.stringify({ messages: [{ role: 'user', content: 'What is the total?' }] });

test.each([
  { token: 'missing', headers: {} },
  { token: 'unknown', headers: { authorization: 'Bearer no-such-token' } },
  { token: 'the platform key', headers: { authorization: `Bearer ${platformKey}` } },
])('refuses a call whose token is $token', async ({ headers }) => {
  const response = await gateway.fetch('/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: question,
  });

  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject(invalidToken.body);
  expect(gateway.tries).toEqual([]);
});

test('refuses a revoked token, and still gives the record of its attempt', async () => {
  const attempt = await gateway.issue();
  await attempt.askAndRead('default');

  expect(await attempt.revoke()).toMatchObject({ status: 200, body: { steps: 1 } });

  expect(await attempt.askAndRead('default')).toMatchObject(invalidToken);
  expect(await attempt.record()).toMatchObject({ steps: 1 });
  expect(await attempt.revoke()).toMatchObject({ status: 200 });
});

test('forgets an attempt when told to, and its token with it', async () => {
  const attempt = await gateway.issue();

  expect(await gateway.control('DELETE', `/attempts/${attempt.id}`)).toMatchObject({ status: 204 });

  expect(await attempt.askAndRead('default')).toMatchObject(invalidToken);
  expect(await gateway.control('GET', `/attempts/${attempt.id}`)).toMatchObject({ status: 404 });
  // A clean-up that is not sure it ran can run again.
  expect(await gateway.control('DELETE', `/attempts/${attempt.id}`)).toMatchObject({ status: 204 });
});

test('refuses a token used from a network other than its own', async () => {
  const elsewhere = await gateway.issue({ network: '10.1.2.0/24' });
  expect(await elsewhere.askAndRead('default')).toMatchObject(invalidToken);

  // The same machine over IPv6 is a network of its own.
  const here = await gateway.issue();
  expect((await here.ask('default', {}, { host: '[::1]' })).status).toBe(401);
  expect((await here.ask('default')).status).toBe(200);
});

test('gives an attempt one token only', async () => {
  const { id } = await gateway.issue();

  await expect(gateway.issue({ attempt: id })).rejects.toThrow('already has a token');
});

test.each([
  { name: 'no network', terms: { network: undefined } },
  { name: 'a network that is not one', terms: { network: 'gof-trial-1' } },
  { name: 'no step budget', terms: { step_budget: undefined } },
  { name: 'a token budget of nothing', terms: { token_budget: 0 } },
  { name: 'settings it does not know', terms: { settings: { model: 'any', top_k: 4 } } },
])('issues no token for terms with $name', async ({ terms }) => {
  await expect(gateway.issue(terms)).rejects.toThrow('"statusCode":400');
});

test('offers nothing of the control interface where a trial can reach it', async () => {
  const attempt = await gateway.issue();

  for (const path of [`/attempts/${attempt.id}`, '/attempts', '/status']) {
    expect((await gateway.fetch(path)).status).toBe(404);
  }
  expect((await gateway.fetch('/attempts', { method: 'POST' })).status).toBe(404);
  const health = await gateway.fetch('/health');
  expect(health.status).toBe(200);
  expect(await health.json()).toEqual({ status: 'ok' });
});
