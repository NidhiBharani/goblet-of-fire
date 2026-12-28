import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

const complete = {
  DATABASE_URL: 'postgresql://postgres:test@127.0.0.1:1/goblet',
  REDIS_URL: 'redis://127.0.0.1:1',
  GRADING_URL: 'http://127.0.0.1:1',
  GATEWAY_CONTROL_URL: 'http://127.0.0.1:1',
  ADMIN_EMAIL: 'mara@shop.example',
};

/** Starts the built service, as the container does, with only the given settings. */
function start(entryPoint: string, settings: Record<string, string>) {
  const file = resolve(import.meta.dirname, '../dist', entryPoint);
  return spawnSync(process.execPath, [file], {
    env: settings,
    encoding: 'utf8',
    timeout: 10_000,
  });
}

test.each(['main.js', 'orchestrator.js', 'setup.js'])(
  '%s stops and names every setting that is missing or empty',
  (entryPoint) => {
    const { status, stderr } = start(entryPoint, {
      REDIS_URL: complete.REDIS_URL,
      GRADING_URL: '',
    });

    expect(status).toBe(1);
    expect(stderr).toContain('DATABASE_URL');
    expect(stderr).toContain('GRADING_URL');
    expect(stderr).toContain('ADMIN_EMAIL');
    expect(stderr).not.toContain('REDIS_URL');
  },
);

test('names a setting with a wrong value without printing the value', () => {
  const { status, stderr } = start('main.js', { ...complete, DATABASE_URL: 'hunter2' });

  expect(status).toBe(1);
  expect(stderr).toContain('DATABASE_URL');
  expect(stderr).not.toContain('hunter2');
});
