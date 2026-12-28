import type { INestApplication } from '@nestjs/common';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  adminEmail,
  hoursLater,
  newPassword,
  Platform,
  usePasswordLink,
  Visitor,
  type Answer,
} from './platform.js';

const password = newPassword();
const minutes = (count: number) => count / 60;
let platform: Platform;
let app: INestApplication;
let origin: string;

beforeEach(async () => {
  platform = await Platform.start();
  ({ app, origin } = await platform.startApi());
  await usePasswordLink(new Visitor(origin), await platform.setUp(), password);
});

afterEach(async () => {
  vi.useRealTimers();
  await app.close();
  await platform.stop();
});

/** A visitor from an address of their own. */
function from(lastPart: number): Visitor {
  return new Visitor(origin, `192.0.2.${String(lastPart)}`);
}

async function wrongTries(count: number, email: string, visitor: (n: number) => Visitor) {
  const answers: Answer[] = [];
  for (let n = 1; n <= count; n++) {
    answers.push(await visitor(n).signIn(email, `${newPassword()} is wrong`));
  }
  return answers;
}

const incorrect = {
  status: 401,
  body: {
    message:
      'Incorrect email or password. Sign-in pauses for 15 minutes after 10 incorrect attempts.',
  },
};
const paused = {
  status: 429,
  body: {
    message: 'Sign-in is paused after too many incorrect attempts. Try again in 15 minutes.',
  },
};

test('10 wrong tries on an account pause it for 15 minutes, whatever address they come from', async () => {
  const answers = await wrongTries(10, adminEmail, from);
  for (const answer of answers) expect(answer).toMatchObject(incorrect);

  expect(await from(50).signIn(adminEmail, password)).toMatchObject(paused);
  hoursLater(minutes(14.9));
  expect((await from(50).signIn(adminEmail, password)).status).toBe(429);
  hoursLater(minutes(0.2));
  expect((await from(50).signIn(adminEmail, password)).status).toBe(204);
});

test('an address with no account gets the same answers as one with an account', async () => {
  const answers = await wrongTries(11, 'nobody@shop.example', from);

  for (const answer of answers.slice(0, 10)) expect(answer).toMatchObject(incorrect);
  expect(answers[10]).toMatchObject(paused);
});

test('10 wrong tries from one address pause that address and no other', async () => {
  await wrongTries(5, 'one@shop.example', () => from(1));
  await wrongTries(5, 'two@shop.example', () => from(1));

  expect(await from(1).signIn(adminEmail, password)).toMatchObject(paused);
  expect((await from(2).signIn(adminEmail, password)).status).toBe(204);
});

test('10 tries sent at once count as 10', async () => {
  const answers = await Promise.all(
    Array.from({ length: 25 }, (_, n) => from(n + 1).signIn(adminEmail, 'wrong')),
  );

  expect(answers.filter(({ status }) => status === 401)).toHaveLength(10);
  expect(answers.filter(({ status }) => status === 429)).toHaveLength(15);
});

test('signing in clears the count of the account', async () => {
  await wrongTries(9, adminEmail, from);
  expect((await from(50).signIn(adminEmail, password)).status).toBe(204);
  await wrongTries(9, adminEmail, (n) => from(n + 100));

  expect((await from(51).signIn(adminEmail, password)).status).toBe(204);
});

test('the tries per account, the tries per address and the pause are settings', async () => {
  const strict = await platform.startApi({
    env: {
      SIGN_IN_TRIES_PER_ACCOUNT: '2',
      SIGN_IN_TRIES_PER_ADDRESS: '3',
      SIGN_IN_PAUSE_MINUTES: '1',
    },
  });
  const at = (part: number) => new Visitor(strict.origin, `198.51.100.${String(part)}`);

  await wrongTries(2, adminEmail, at);
  expect((await at(50).signIn(adminEmail, password)).status).toBe(429);
  await wrongTries(3, 'nobody@shop.example', () => at(60));
  await wrongTries(1, 'someone@shop.example', () => at(60));
  expect((await at(60).signIn('else@shop.example', password)).status).toBe(429);
  hoursLater(minutes(1.1));
  expect((await at(50).signIn(adminEmail, password)).status).toBe(204);
  await strict.app.close();
});
