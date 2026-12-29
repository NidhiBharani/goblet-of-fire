import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';

// The real service from compose.yaml, on real Docker networks: what a trial's container can and
// cannot reach depends on them alone. Each run has its own project name and publishes no port.
const project = `gof-gateway-${randomBytes(4).toString('hex')}`;
const control = `${project}_control`;
const trials = [`${project}-trial-1`, `${project}-trial-2`];
const image = `${project}-gateway`;
let gatewayContainer: string;

const env = {
  ...process.env,
  COMPOSE_PROJECT_NAME: project,
  // A developer's own .env must not change what is tested.
  COMPOSE_DISABLE_ENV_FILE: '1',
  CANNED_MODEL: '1',
  OPENAI_API_KEY: '',
  ALLOW_LIVE_MODEL_CALLS: '0',
  // Compose reads the whole file, so it needs these even though nothing here uses them.
  POSTGRES_PASSWORD: 'unused',
  ADMIN_EMAIL: 'unused',
};

function docker(...args: string[]): string {
  const cwd = resolve(import.meta.dirname, '../../..');
  return execFileSync('docker', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
}

beforeAll(() => {
  docker('compose', 'up', '--build', '--wait', 'gateway', 'canned-model');
  gatewayContainer = docker('compose', 'ps', '--quiet', 'gateway');
  for (const network of trials) {
    docker('network', 'create', '--internal', network);
    docker('network', 'connect', '--alias', 'gateway', network, gatewayContainer);
  }
}, 300_000);

afterAll(() => {
  for (const network of trials) {
    spawnSync('docker', ['network', 'disconnect', '--force', network, gatewayContainer]);
    spawnSync('docker', ['network', 'rm', network]);
  }
  docker('compose', 'down', '--volumes', '--rmi', 'local', '--timeout', '5');
}, 60_000);

const reached = z.union([
  z.object({ status: z.number(), body: z.unknown() }),
  z.object({ failed: z.string() }),
]);

/** Makes one request from a new container that is on this network alone. */
function requestFrom(
  network: string,
  url: string,
  init: RequestInit = {},
): z.infer<typeof reached> {
  const script = `
    const [url, init] = JSON.parse(process.argv[1]);
    const signal = AbortSignal.timeout(5000);
    const answer = await fetch(url, { ...init, signal }).then(
      async (response) => ({ status: response.status, body: await response.json() }),
      (error) => ({ failed: error.cause?.code ?? error.name }),
    );
    console.log(JSON.stringify(answer));`;
  const run = ['run', '--rm', '--network', network, image];
  const command = ['node', '--input-type=module', '--eval', script, JSON.stringify([url, init])];
  return reached.parse(JSON.parse(docker(...run, ...command)));
}

function subnetOf(network: string): string {
  return docker('network', 'inspect', '--format', '{{(index .IPAM.Config 0).Subnet}}', network);
}

function gatewayAddress(network: string): string {
  const format = `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`;
  return docker('inspect', '--format', format, gatewayContainer);
}

const headers = { 'content-type': 'application/json' };

/** Issues a token for an attempt on this network, from the control network. */
function issue(network: string): string {
  const terms = {
    attempt: `${network}-${randomBytes(4).toString('hex')}`,
    network: subnetOf(network),
    settings: {
      model: 'gpt-6-luna',
      temperature: null,
      thinking_effort: null,
      max_output_tokens: null,
    },
    step_budget: 30,
    token_budget: 200_000,
  };
  const init = { method: 'POST', headers, body: JSON.stringify(terms) };
  const answer = requestFrom(control, 'http://gateway-control:3001/attempts', init);
  return z.object({ body: z.object({ trial_token: z.string() }) }).parse(answer).body.trial_token;
}

function chatFrom(network: string, token: string) {
  return requestFrom(network, 'http://gateway:3000/v1/chat/completions', {
    method: 'POST',
    headers: { ...headers, authorization: `Bearer ${token}` },
    body: JSON.stringify({
      model: 'any-model',
      messages: [{ role: 'user', content: 'What is the total?' }],
    }),
  });
}

const [first = '', second = ''] = trials;

test('answers a token on its own trial network and on no other', () => {
  const token = issue(first);

  expect(chatFrom(first, token)).toMatchObject({
    status: 200,
    body: { choices: [{ message: { content: 'The total is 42.' } }] },
  });
  expect(chatFrom(second, token)).toMatchObject({ status: 401 });
  expect(chatFrom(control, token)).toMatchObject({ status: 401 });
}, 60_000);

test('answers the control interface on the control network and not on a trial network', () => {
  const answered = { status: 200, body: { proxy_link: 'canned_model' } };
  const expectOnlyControlAnswered = () => {
    expect(requestFrom(control, 'http://gateway-control:3001/status')).toEqual(answered);
    expect(requestFrom(first, 'http://gateway:3001/status')).toEqual({ failed: 'ECONNREFUSED' });
    expect(requestFrom(first, 'http://gateway-control:3001/status')).toHaveProperty('failed');
    const address = gatewayAddress(control);
    expect(requestFrom(first, `http://${address}:3001/status`)).toHaveProperty('failed');
  };
  expectOnlyControlAnswered();

  // After a restart the service finds the trial networks already there. The second command only waits:
  // some versions of Compose would replace the container, and with it lose the networks joined above.
  docker('compose', 'restart', 'gateway');
  docker('compose', 'up', '--no-recreate', '--wait', 'gateway');

  expectOnlyControlAnswered();
}, 120_000);

test('refuses a trial that finds a way to the control address', () => {
  // More than a trial's container may do: it adds a route to that address through the gateway.
  const address = gatewayAddress(control);
  const redis = docker('compose', 'config', '--images', 'redis');
  const script = `ip route add ${address}/32 via ${gatewayAddress(first)} && echo routed &&
    wget -T 5 -O - http://${address}:3001/status 2>&1`;
  const run = ['run', '--rm', '--cap-add', 'NET_ADMIN', '--network', first, redis];

  const { stdout } = spawnSync('docker', [...run, 'sh', '-c', script], { encoding: 'utf8' });

  expect(stdout).toMatch(/^routed/);
  expect(stdout).toMatch(/403 Forbidden|timed out/);
  expect(stdout).not.toContain('proxy_link');
}, 60_000);
