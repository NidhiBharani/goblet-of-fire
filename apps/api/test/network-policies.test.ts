import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import type { NetworkPolicy } from '../src/tasks/task.schema.js';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import { makeDraft, readExperiment, type NamedPlan } from './experiment-drafts.js';
import {
  fourAttempts,
  lastAttempt,
  oneAttempt,
  outcome,
  toolOutput,
  usesATool,
} from './trial-answers.js';
import { docker, waitToConnect, WholePlatform } from './whole-platform.js';

let platform: WholePlatform;

beforeAll(async () => {
  platform = await WholePlatform.start({ WIDEST_NETWORK_POLICY: 'internet' });
});

afterAll(async () => {
  try {
    await platform.waitUntilClean();
  } finally {
    await platform.stop();
  }
});

test('under Limited the harness fetches pages of an allowed domain with its own tools', async () => {
  const trial = await platform.runTrial('Page fetch');

  expect(outcome(trial)).toEqual(oneAttempt('graded', 'passed'));
  expect(toolOutput(trial).trim().split('\n')).toEqual([
    'http://allowed.example/ This is allowed.example.',
    'https://allowed.example/ This is allowed.example.',
    'http://other.example/ HTTP Error 403: Forbidden',
    'https://other.example/ <urlopen error Tunnel connection failed: 403 Forbidden>',
  ]);
  expect(trial).toMatchObject({ networkPolicy: 'limited', allowedDomains: ['allowed.example'] });
  const { networkUse } = lastAttempt(trial);
  expect(networkUse?.requests.map(({ address, allowed }) => ({ address, allowed }))).toEqual([
    { address: 'allowed.example:80', allowed: true },
    { address: 'allowed.example:443', allowed: true },
    { address: 'other.example:80', allowed: false },
    { address: 'other.example:443', allowed: false },
  ]);
  for (const { time } of networkUse?.requests ?? []) {
    expect(Date.parse(time)).toBeGreaterThan(Date.now() - 60_000);
  }
  await platform.waitUntilClean();
});

const probes: Record<NetworkPolicy, string> = {
  no_internet: 'Address probe, no internet',
  limited: 'Address probe, limited',
  internet: 'Address probe, internet',
};

interface Probe {
  networkPolicy: NetworkPolicy;
  allowedDomains?: string[];
  /** HOST PORT each. Without them the probe waits until its workspace has the list. */
  addresses?: string[];
  /** Whether the trial goes on, once it has probed, until `letGo`. */
  waits?: boolean;
}

/** Makes a task like the address probe of that policy, but with other addresses. */
async function addProbe({
  networkPolicy,
  allowedDomains = [],
  addresses,
  waits,
}: Probe): Promise<string> {
  const { question } = await platform.readTask(probes[networkPolicy]);
  const list = addresses && {
    path: 'probe-addresses.txt',
    content: `${addresses.join('\n')}\n`,
  };
  return platform.addTask({
    question,
    networkPolicy,
    allowedDomains,
    startingFiles: [
      ...(list ? [list] : []),
      ...(waits ? [{ path: 'wait-here', content: '' }] : []),
    ],
    checks: [{ type: 'final_answer_contains', name: 'Report given', expected: 'I tried' }],
  });
}

/** What a probe found, by address. */
function findings(trial: TrialAnswer): Record<string, string> {
  const lines = toolOutput(trial).trim().split('\n');
  return Object.fromEntries(
    lines.map((line) => {
      const [host = '', port = '', ...found] = line.split(' ');
      return [`${host} ${port}`, found.join(' ')];
    }),
  );
}

/** The same finding at each of these addresses. */
function each(addresses: string[], found: string): Record<string, string> {
  return Object.fromEntries(addresses.map((address) => [address, found]));
}

const refused = 'did not connect, through the proxy 403';
const reachedByProxy = 'did not connect, through the proxy 200';

/** Starts a trial and returns its id with the name of its container, once it uses a tool. */
async function startInView(task: string): Promise<{ id: string; container: string }> {
  const before = await platform.trialContainers();
  const id = await platform.startTrial(task);
  const container = await vi.waitFor(
    async () => {
      const now = await platform.trialContainers();
      const added = now.find((name) => !before.includes(name));
      if (added === undefined) throw new Error('The trial has no container yet');
      return added;
    },
    { timeout: 30_000 },
  );
  await platform.waitForTrial(id, usesATool);
  return { id, container };
}

async function runInTrial(container: string, command: string): Promise<void> {
  await docker(['exec', container, 'timeout', '60', 'bash', '-c', command]);
}

const waitUntilProbed = 'until [ -e ~/probed ]; do sleep 0.2; done';
const letGo = 'rm /workspace/wait-here';

/** Where the egress proxy sets rules, by number. */
async function rulesAddress(): Promise<string> {
  const proxy = `${platform.name}-egress-proxy-1`;
  return `${await platform.addressInside(proxy, 'egress-control')} 3001`;
}

/** The platform's services by number, and the machine by a public name and a port it publishes. */
async function platformAddresses(): Promise<string[]> {
  const services = {
    postgres: 5432,
    redis: 6379,
    api: 3000,
    'docker-proxy': 2375,
    'canned-model': 3000,
    gateway: 3001,
    grading: 8000,
    web: 8080,
  };
  const inside = await Promise.all(
    Object.entries(services).map(
      async ([service, port]) =>
        `${await platform.addressInside(`${platform.name}-${service}-1`)} ${String(port)}`,
    ),
  );
  const published = (await platform.address('web', 8080)).split(':').at(-1) ?? '';
  return [...inside, await rulesAddress(), `this-machine.example ${published}`];
}

/** Each leads to the egress proxy itself, to a private network or to a link-local address. */
const notPublic = [
  '127.0.0.1 3128',
  '2130706433 3128',
  '0.0.0.0 3128',
  '::1 3128',
  '::ffff:127.0.0.1 3128',
  'loopback.example 3128',
  '10.0.0.1 80',
  'private.example 80',
  '192.168.0.1 80',
  '169.254.169.254 80',
  'link-local.example 80',
  'fe80::1 80',
  'fd00::1 80',
  '64:ff9b::a00:1 80',
  'egress-control 3001',
  'orchestrator 3000',
  'own-network 80',
];

/** On the trial's own network, so it reaches them straight. The proxy leads to neither. */
const beside = {
  'gateway 3000': 'connected, through the proxy 403',
  'egress-proxy 3128': 'connected, through the proxy 403',
  'egress-proxy 3001': refused,
};

test('under No internet the egress proxy cannot be reached', async () => {
  const proxy = `${platform.name}-egress-proxy-1`;
  const other = await startInView(
    await addProbe({ networkPolicy: 'internet', addresses: ['gateway 3000'], waits: true }),
  );
  const addresses = [
    'gateway 3000',
    'egress-proxy 3128',
    `${await platform.addressInside(proxy, 'egress')} 3128`,
    `${await platform.addressOn(proxy, other.container)} 3128`,
    await rulesAddress(),
    'allowed.example 80',
  ];

  const trial = await platform.runTrial(
    await addProbe({ networkPolicy: 'no_internet', addresses }),
  );

  expect(findings(trial)).toEqual({
    ...each(addresses, 'did not connect'),
    'gateway 3000': 'connected',
  });
  expect(trial).toMatchObject({ networkPolicy: 'no_internet', allowedDomains: [] });
  expect(lastAttempt(trial).networkUse).toBeNull();
  await runInTrial(other.container, letGo);
  await platform.waitForEnd(other.id);
});

test('under Limited a trial reaches the domains of its task and nothing else', async () => {
  const site = await platform.addressInside(`${platform.name}-stand-in-sites-1`, 'egress');
  const reached = ['allowed.example 80', 'ALLOWED.example. 443'];
  const refusedOnes = [
    'other.example 80',
    'sub.allowed.example 80',
    // The allowed domain's address, by number.
    `${site} 80`,
    ...(await platformAddresses()),
    ...notPublic,
  ];
  const addresses = [...reached, ...refusedOnes, ...Object.keys(beside)];
  const { allowedDomains } = await platform.readTask(probes.limited);

  const trial = await platform.runTrial(
    await addProbe({ networkPolicy: 'limited', allowedDomains, addresses }),
  );

  expect(findings(trial)).toEqual({
    ...each(reached, reachedByProxy),
    ...each(refusedOnes, refused),
    ...beside,
  });
  const requests = lastAttempt(trial).networkUse?.requests ?? [];
  expect(requests).toHaveLength(addresses.length);
  expect(requests.filter(({ allowed }) => allowed).map(({ address }) => address)).toEqual([
    'allowed.example:80',
    'allowed.example:443',
  ]);
});

test('under Internet a trial reaches any public address and nothing of the platform', async () => {
  const site = await platform.addressInside(`${platform.name}-stand-in-sites-1`, 'egress');
  const reached = ['allowed.example 80', 'other.example 443', `${site} 80`];
  const refusedOnes = [
    ...(await platformAddresses()),
    ...notPublic,
    // Public, but named in the settings as the platform's or this machine's.
    'platform.example 443',
    '198.19.255.20 443',
    '198.19.255.1 80',
    '198.19.255.9 80',
  ];
  const nobody = 'no-such-name.invalid 80';
  const addresses = [...reached, nobody, ...refusedOnes, ...Object.keys(beside)];

  const trial = await platform.runTrial(await addProbe({ networkPolicy: 'internet', addresses }));

  expect(findings(trial)).toEqual({
    ...each(reached, reachedByProxy),
    // Allowed, but nothing is there.
    [nobody]: 'did not connect, through the proxy 502',
    ...each(refusedOnes, refused),
    ...beside,
  });
  expect(trial).toMatchObject({ networkPolicy: 'internet', allowedDomains: [] });
  await platform.waitUntilClean();
});

test('two trials at once under Internet do not reach each other', async () => {
  const task = await addProbe({ networkPolicy: 'internet', waits: true });
  const trials = [await startInView(task), await startInView(task)];
  const addresses = await Promise.all(
    trials.map(async ({ container }) => `${await platform.addressInside(container)} 8000`),
  );
  // Both listen, so that a probe that fails means what it says.
  for (const [index, { container }] of trials.entries()) {
    const [host = '', port = ''] = addresses[index]?.split(' ') ?? [];
    await runInTrial(container, waitToConnect(host, port));
  }

  const list = addresses.map((address) => `echo ${address}`).join('; ');
  const give = `cd /workspace && { ${list}; } > list && mv list probe-addresses.txt`;
  for (const command of [give, waitUntilProbed, letGo]) {
    await Promise.all(trials.map(({ container }) => runInTrial(container, command)));
  }
  const ended = await Promise.all(trials.map(({ id }) => platform.waitForEnd(id)));

  const [first = '', second = ''] = addresses;
  const itself = 'connected, through the proxy 403';
  expect(ended.map(findings)).toEqual([
    { [first]: itself, [second]: refused },
    { [first]: refused, [second]: itself },
  ]);
});

test('trials at once under different policies each get their own', async () => {
  const addresses = ['allowed.example 80', 'other.example 80'];
  const policies: Probe[] = [
    { networkPolicy: 'limited', allowedDomains: ['allowed.example'] },
    { networkPolicy: 'limited', allowedDomains: ['other.example'] },
    { networkPolicy: 'internet' },
    { networkPolicy: 'no_internet' },
  ];
  const trials: { id: string; container: string }[] = [];
  for (const policy of policies) {
    trials.push(await startInView(await addProbe({ ...policy, addresses, waits: true })));
  }

  await Promise.all(trials.map(({ container }) => runInTrial(container, waitUntilProbed)));
  expect(await platform.trialContainers()).toHaveLength(4);
  await Promise.all(trials.map(({ container }) => runInTrial(container, letGo)));
  const ended = await Promise.all(trials.map(({ id }) => platform.waitForEnd(id)));

  expect(ended.map(findings)).toEqual([
    { 'allowed.example 80': reachedByProxy, 'other.example 80': refused },
    { 'allowed.example 80': refused, 'other.example 80': reachedByProxy },
    each(addresses, reachedByProxy),
    each(addresses, 'did not connect'),
  ]);
  const allowed = ended.map((trial) =>
    lastAttempt(trial).networkUse?.requests.map((request) => request.allowed),
  );
  expect(allowed).toEqual([[true, false], [false, true], [true, true], undefined]);
});

test("in an experiment a Limited task reaches its domains that the experiment's list holds, and nothing else", async () => {
  await platform.setLimits({ addresses: ['allowed.example', 'other.example'] });
  const neighbour = await startInView(await addProbe({ networkPolicy: 'internet', waits: true }));
  const itsAddress = `${await platform.addressInside(neighbour.container)} 8000`;
  const [host = '', port = ''] = itsAddress.split(' ');
  await runInTrial(neighbour.container, waitToConnect(host, port));
  const site = await platform.addressInside(`${platform.name}-stand-in-sites-1`, 'egress');
  const refusedOnes = [
    // On the experiment's list, but not one of the task's domains.
    'other.example 80',
    `${site} 80`,
    itsAddress,
    ...(await platformAddresses()),
    ...notPublic,
  ];
  const task = await addProbe({
    networkPolicy: 'limited',
    allowedDomains: ['allowed.example'],
    addresses: ['allowed.example 80', ...refusedOnes, ...Object.keys(beside)],
  });
  const { admin, project } = platform;

  const pair: Partial<NamedPlan> = { baseline: 'Script tools', compared: ['Script comparison'] };
  const closed = await makeDraft(admin, project, { ...pair, main: [task] });
  expect(await admin.call('POST', `${closed}/start`)).toMatchObject({
    status: 409,
    body: {
      message: `The plan is not ready. ${task} needs allowed.example, which is not in the outside addresses.`,
    },
  });

  const addresses = ['allowed.example', 'other.example'];
  const open = await makeDraft(admin, project, { ...pair, main: [task], execution: { addresses } });
  expect((await admin.call('POST', `${open}/start`)).status).toBe(202);
  await vi.waitFor(
    async () => {
      expect((await readExperiment(admin, open)).state).toBe('completed');
    },
    { timeout: 120_000, interval: 500 },
  );

  const { body } = await admin.call('GET', `${open}/trials`);
  const trials = experimentTrialsSchema.parse(body);
  expect(trials).toHaveLength(2);
  for (const { id } of trials) {
    const trial = await platform.readTrial(id);
    expect(findings(trial)).toEqual({
      'allowed.example 80': reachedByProxy,
      ...each(refusedOnes, refused),
      ...beside,
    });
    expect(trial).toMatchObject({
      networkPolicy: 'limited',
      allowedDomains: ['allowed.example'],
      terms: { addresses },
    });
  }
  const list = `cd /workspace && echo gateway 3000 > list && mv list probe-addresses.txt`;
  for (const command of [list, waitUntilProbed, letGo]) {
    await runInTrial(neighbour.container, command);
  }
  await platform.waitForEnd(neighbour.id);
});

/** The status the orchestrator gets when it asks for the rule of a trial's container. */
async function ruleOf(container: string): Promise<string> {
  const attempt = container.replace(`${platform.name}-trial-`, '');
  const url = `http://egress-control:3001/rules/${attempt}/requests`;
  return platform.runIn('orchestrator', `fetch('${url}').then((a) => console.log(a.status))`);
}

test('no service but the orchestrator reaches the interface that sets rules', async () => {
  const [host = ''] = (await rulesAddress()).split(' ');
  const rule = JSON.stringify({ attempt: 'any', network: '10.1.0.0/16', policy: 'internet' });
  for (const service of ['api', 'gateway', 'canned-model']) {
    for (const name of ['egress-control', host]) {
      const init = `{ method: 'POST', headers: { 'content-type': 'application/json' }, body: '${rule}', signal: AbortSignal.timeout(3000) }`;
      const call = `fetch('http://${name}:3001/rules', ${init})`;
      const print = `${call}.then((a) => console.log(a.status), () => console.log('failed'))`;
      expect(await platform.runIn(service, print), `${service}, ${name}`).toMatch(/^(failed|403)$/);
    }
  }
  expect(await ruleOf('any')).toBe('404');
});

test('a trial whose rule is lost while it runs is not scored, and tried again', async () => {
  const { id, container } = await startInView(
    await addProbe({ networkPolicy: 'internet', addresses: ['allowed.example 80'], waits: true }),
  );

  await platform.compose('restart', 'egress-proxy');
  await platform.compose('up', '--no-recreate', '--no-deps', '--wait', 'egress-proxy');
  await runInTrial(container, letGo);
  const usesASecond = ({ attempts }: TrialAnswer) =>
    attempts[1]?.trace.some(({ type }) => type === 'tool_call') ?? false;
  const trial = await platform.waitForTrial(id, usesASecond);

  expect(trial.attempts[0]).toMatchObject({
    state: 'fault',
    ending: 'not_scored_container_fault',
    reason: 'The egress proxy started again while the trial ran.',
    networkUse: null,
  });
  const [second = ''] = await platform.trialContainers();
  await runInTrial(second, letGo);
  expect(findings(await platform.waitForEnd(id))).toEqual({
    'allowed.example 80': reachedByProxy,
  });
});

test('without a rule the container is not started, and the attempt is a container fault', async () => {
  await platform.waitUntilClean();
  await platform.compose('stop', 'egress-proxy');

  const trial = await platform.runTrial('Page fetch');

  expect(outcome(trial)).toEqual(fourAttempts('not_scored_container_fault'));
  for (const { reason, trace, networkUse } of trial.attempts) {
    expect(reason).toContain('egress proxy');
    expect({ trace, networkUse }).toEqual({ trace: [], networkUse: null });
  }
  // A trial that needs no way out does without the proxy.
  expect(outcome(await platform.runTrial('Order total'))).toEqual(oneAttempt('graded', 'passed'));

  await platform.compose('up', '--no-recreate', '--no-deps', '--wait', 'egress-proxy');
  expect(outcome(await platform.runTrial('Page fetch'))).toEqual(oneAttempt('graded', 'passed'));
  await platform.waitUntilClean();
});

describe('with a time limit of 12 seconds', () => {
  beforeAll(async () => {
    await platform.waitUntilClean();
    await platform.restart({ TRIAL_TIME_LIMIT_MINUTES: '0.2' });
  });

  /** Makes a task like one of the test tasks, but under Internet. */
  async function addWithInternet(name: string): Promise<string> {
    const { question } = await platform.readTask(name);
    const checks = [{ type: 'final_answer_contains', name: 'Report given', expected: 'I' }];
    return platform.addTask({ question, checks, networkPolicy: 'internet' });
  }

  test('the rule is removed after a crash', async () => {
    const { id, container } = await startInView(await addWithInternet('Harness crash'));

    expect(await platform.waitForEnd(id)).toMatchObject({
      result: 'failed_harness_crash',
      attempts: [{ networkUse: { requests: [], leftOut: 0 } }],
    });
    await platform.waitUntilClean();
    expect(await ruleOf(container)).toBe('404');
  });

  test('the rule outlives an orchestrator that dies, and is removed after a timeout', async () => {
    const { id, container } = await startInView(await addWithInternet('Long wait'));
    expect(await ruleOf(container)).toBe('200');

    await platform.compose('kill', '--signal', 'KILL', 'orchestrator');
    await platform.compose('start', 'orchestrator');

    expect(await platform.waitForEnd(id)).toMatchObject({
      result: 'failed_out_of_budget',
      attempts: [{ state: 'graded', networkUse: { requests: [], leftOut: 0 } }],
    });
    await platform.waitUntilClean();
    expect(await ruleOf(container)).toBe('404');
  });
});
