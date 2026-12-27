import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { affected, inventory, isTest, isSource, modules, roles } from './test-map.js';
const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  { encoding: 'utf8' },
)
  .split('\0')
  .filter(Boolean);
const tests = inventory(files);
test('every source and test has a module or role', () => {
  assert.deepEqual(
    files.filter((file) => isSource(file) && !affected(file, tests)),
    [],
  );
  assert.deepEqual(
    files.filter((file) => isTest(file) && !tests.has(file)),
    [],
  );
  for (const [file, { tags, part }] of tests) {
    assert.ok(existsSync(file), file);
    assert.ok(
      tags.length && tags.every((tag) => (part === 'journeys' ? roles : modules).includes(tag)),
      file,
    );
  }
});
test('shared changes widen selection and unrelated paths have no inferred owner', () => {
  for (const file of [
    'compose.yaml',
    'apps/web/src/ui/Table.vue',
    'apps/api/prisma/schema.prisma',
    'python/runner/src/runner/main.py',
    'packages/contracts/schema/Plan.json',
    'e2e/sign-in.ts',
  ])
    assert.deepEqual(affected(file, tests), ['*']);
  assert.equal(affected('apps/web/src/new-module/page.vue', tests), undefined);
  assert.deepEqual(affected('apps/web/src/experiments/ResultsPage.vue', tests), ['results']);
});

function plan(...args) {
  return execFileSync(process.execPath, ['tools/suite.js', ...args], {
    encoding: 'utf8',
    env: { ...process.env, GOF_PLAN: '1' },
  });
}

test('each role runs its own journey and no module test', () => {
  for (const role of roles) {
    const output = plan('journey', role);
    assert.deepEqual(output.match(/\S+\.spec\.ts/g), ['e2e/tests/' + role + '-journey.spec.ts']);
  }
});
test('results includes all three languages and leaves role journeys out', () => {
  const output = plan('module', 'results');
  for (const name of ['trial.spec.ts', 'experiment-results.test.ts', 'test_compare.py'])
    assert.ok(output.includes(name));
  assert.doesNotMatch(output, /-journey\.spec\.ts|test_grade\.py|accounts\.spec\.ts/);
});
test('the release plan includes every test file exactly once', () => {
  const output = plan('all').split(/\s+/);
  for (const file of tests.keys())
    assert.equal(output.filter((word) => word === file).length, 1, file);
});
