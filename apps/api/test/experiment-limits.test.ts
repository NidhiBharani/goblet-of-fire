import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  limitsInForceSchema,
  type LimitsInForce,
} from '../src/experiment-limits/experiment-limits.schema.js';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let engineer: Visitor;
const testPassword = newPassword();

const address = '/api/experiment-limits';
const anyTime: unknown = expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/);

/** The Experiment limits part of docs/prd/settings.md. */
const sheet = {
  minutesPerTrial: 30,
  tokensPerTrial: 500_000,
  concurrentTrials: 8,
  processors: 4,
  memoryGb: 8,
  diskGb: 20,
  addresses: [],
};

beforeAll(async () => {
  platform = await Platform.start({
    TEST_ACCOUNTS_PASSWORD: testPassword,
    WIDEST_NETWORK_POLICY: 'limited',
  });
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  engineer = new Visitor(started.origin);
  await engineer.signIn('engineer@test.example', testPassword);
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

test('a config editor can read just the token ceiling for a harness', async () => {
  expect(await engineer.call('GET', address + '/token-budget')).toEqual({
    status: 200,
    body: { tokensPerTrial: 500_000 },
  });
});

test('a fresh platform has the limits of the Settings sheet, set by the platform', async () => {
  const byThePlatform = { by: null, at: anyTime };

  expect(await engineer.call('GET', address)).toEqual({
    status: 200,
    body: {
      number: 1,
      saved: byThePlatform,
      limits: sheet,
      lastSet: {
        minutesPerTrial: byThePlatform,
        tokensPerTrial: byThePlatform,
        concurrentTrials: byThePlatform,
        processors: byThePlatform,
        memoryGb: byThePlatform,
        diskGb: byThePlatform,
        addresses: byThePlatform,
      },
      workerLimit: 4,
      widestNetworkPolicy: 'limited',
    },
  });
});

async function inForce(): Promise<LimitsInForce> {
  const { status, body } = await engineer.call('GET', address);
  expect(status).toBe(200);
  return limitsInForceSchema.parse(body);
}

test('a save makes the next version, and each limit names who gave it its value', async () => {
  const first = await inForce();
  const lower = { ...sheet, tokensPerTrial: 300_000 };

  const saved = await admin.call('POST', address, lower);

  expect(saved.status).toBe(201);
  const second = await inForce();
  expect(saved.body).toEqual(second);
  expect(second).toMatchObject({ number: first.number + 1, limits: lower, saved: { by: 'Mara' } });
  expect(second.lastSet).toEqual({ ...first.lastSet, tokensPerTrial: second.saved });

  await admin.call('POST', address, { ...lower, addresses: ['shop.example'] });

  const third = await inForce();
  expect(third.number).toBe(second.number + 1);
  expect(third.lastSet).toEqual({ ...second.lastSet, addresses: third.saved });

  const versions = address + '/versions';
  expect(await admin.call('GET', versions)).toEqual({
    status: 200,
    body: [first, second, third].map(({ number, saved, limits }) => ({ number, saved, limits })),
  });
  expect((await engineer.call('GET', versions)).status).toBe(403);
});

test('saves made at once each get a version of their own', async () => {
  const { number } = await inForce();

  const saves = [1, 2, 3, 4, 5].map((concurrentTrials) =>
    admin.call('POST', address, { ...sheet, concurrentTrials }),
  );

  const numbers = (await Promise.all(saves)).map(
    ({ body }) => limitsInForceSchema.parse(body).number,
  );
  expect(numbers.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5].map((more) => number + more));
});

test.each([
  [{ minutesPerTrial: 0 }, 'Minutes per trial must be a whole number above zero.'],
  [{ tokensPerTrial: -1 }, 'Tokens per trial must be a whole number above zero.'],
  [{ concurrentTrials: 1.5 }, 'Concurrent trials must be a whole number above zero.'],
  [{ processors: 0 }, 'Processors must be a whole number above zero.'],
  [{ memoryGb: -8 }, 'Memory in GB must be a whole number above zero.'],
  [{ diskGb: 0 }, 'Disk in GB must be a whole number above zero.'],
  // More than the database can hold.
  [{ tokensPerTrial: 3_000_000_000 }, 'Tokens per trial must be at most 2,147,483,647.'],
  [{ addresses: ['https://shop.example/api'] }, '"https://shop.example/api" is not a domain.'],
  [{ addresses: ['shop.example:443'] }, '"shop.example:443" is not a domain.'],
  [{ addresses: ['*.shop.example'] }, '"*.shop.example" is not a domain.'],
  [{ addresses: [''] }, '"" is not a domain.'],
  [{ addresses: ['8.8.8.8'] }, '"8.8.8.8" is not a domain.'],
  // Another way to write 127.0.0.1.
  [{ addresses: ['0x7f.1'] }, '"0x7f.1" is not a domain.'],
  [{ addresses: ['192.168.1.10'] }, '"192.168.1.10" is a private or local address.'],
  [{ addresses: ['127.0.0.1'] }, '"127.0.0.1" is a private or local address.'],
  [{ addresses: ['169.254.169.254'] }, '"169.254.169.254" is a private or local address.'],
  [{ addresses: ['::1'] }, '"::1" is a private or local address.'],
  [{ addresses: ['localhost'] }, '"localhost" is a private or local address.'],
  [{ addresses: ['postgres'] }, '"postgres" is a private or local address.'],
  [
    { addresses: ['host.docker.internal'] },
    '"host.docker.internal" is a private or local address.',
  ],
  [{ addresses: ['nas.local.'] }, '"nas.local." is a private or local address.'],
])('limits that make no sense are refused: %j', async (change, reason) => {
  const before = await inForce();

  expect(await admin.call('POST', address, { ...sheet, ...change })).toMatchObject({
    status: 400,
    body: { message: reason },
  });
  expect(await inForce()).toEqual(before);
});

test('a refusal gives every reason at once', async () => {
  const limits = { ...sheet, diskGb: 0, addresses: ['shop.example', 'localhost'] };

  expect(await admin.call('POST', address, limits)).toMatchObject({
    status: 400,
    body: {
      message:
        'Disk in GB must be a whole number above zero. "localhost" is a private or local address.',
    },
  });
});

test('an address is kept once, as the egress proxy compares it', async () => {
  const addresses = [' Shop.Example ', 'shop.example.', 'api.shop.example'];

  await admin.call('POST', address, { ...sheet, addresses });

  expect((await inForce()).limits.addresses).toEqual(['api.shop.example', 'shop.example']);
});

test('under No internet no address is accepted, and under Internet one is', async () => {
  const saveUnder = async (widest: string, addresses: string[]) => {
    const other = await platform.startApi({ env: { WIDEST_NETWORK_POLICY: widest } });
    const visitor = new Visitor(other.origin);
    visitor.cookie = admin.cookie;
    const answer = await visitor.call('POST', address, { ...sheet, addresses });
    await other.app.close();
    return answer;
  };

  expect(await saveUnder('no_internet', ['shop.example'])).toMatchObject({
    status: 409,
    body: {
      message:
        'The list of addresses must be empty: the widest network policy this platform allows is No internet.',
    },
  });
  expect((await saveUnder('no_internet', [])).status).toBe(201);
  expect((await saveUnder('internet', ['shop.example'])).status).toBe(201);
});
