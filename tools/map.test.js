import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAdapterKit,
  harnessParts,
  selectChanges,
  affected,
  inventory,
  isTest,
  isSource,
  modules,
  roles,
} from './test-map.js';
const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  { encoding: 'utf8' },
)
  .split('\0')
  .filter(Boolean);
const tests = inventory(files);
test('the distribution leaves task data to the project', () => {
  assert.deepEqual(
    files.filter((file) => file.startsWith('tasks/')),
    [],
  );
});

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
test('the release plan includes each file once, with one kit selection per installed harness', () => {
  const output = plan('all').split(/\s+/);
  for (const file of tests.keys())
    assert.equal(
      output.filter((word) => word === file).length,
      isAdapterKit(file) ? harnessParts(files).length : 1,
      file,
    );
  const harnesses = harnessParts(files);
  assert.ok(harnesses.length);
  const together = plan('harness');
  for (const part of harnesses) {
    const selected = plan(part)
      .split('\n')
      .find((line) => line.startsWith(part + ' '));
    assert.ok(selected?.split(' ').some(isAdapterKit));
    assert.ok(together.includes(selected));
    for (const file of selected.split(' ').slice(1))
      assert.ok(isAdapterKit(file) || file.startsWith('python/harnesses/' + part.slice(8) + '/'));
  }
  assert.doesNotMatch(plan('harness-kit'), /test_adapters\.py/);
});

test('one module omits journeys, crossing modules adds them and unknown paths include checks', () => {
  const trial = 'apps/api/src/trials/trial.schema.ts';
  const browser = 'e2e/tests/trial.spec.ts';
  assert.deepEqual(selectChanges([trial, browser], tests), { tags: ['results'], checks: false });
  assert.deepEqual(selectChanges([trial, 'apps/web/src/tasks/TaskPage.vue'], tests), {
    tags: ['results', 'tasks', ...roles],
    checks: false,
  });
  const why = [];
  for (const path of ['new/unknown', 'compose.yaml'])
    assert.deepEqual(
      selectChanges([path], tests, (...args) => why.push(args.join(' '))),
      { tags: [...modules, ...roles], checks: true },
    );
  assert.match(why[0], /unknown, run everything/);
  assert.deepEqual(selectChanges([], tests), { tags: [], checks: false });
});
test('the trials project and the named trials parts contain the same API tests', () => {
  const list = readFileSync('apps/api/vitest.config.ts', 'utf8');
  const expected = [...list.matchAll(/['"](test\/[^'*"]+\.test\.ts)['"]/g)]
    .map((match) => 'apps/api/' + match[1])
    .sort();
  assert.deepEqual(
    [...tests.values()]
      .filter((t) => t.part.startsWith('trials-') && t.file.startsWith('apps/api/'))
      .map((t) => t.file)
      .sort(),
    expected,
  );
});

test('workers and shared experiment code select the modules they serve', () => {
  for (const [file, tags] of [
    ['apps/api/src/orchestrator/chat-worker.ts', ['chat']],
    ['apps/api/src/orchestrator/task-work.ts', ['tasks', 'reviews']],
    ['apps/web/src/tasks/AddedReplies.vue', ['reviews']],
    ['apps/web/src/experiments/SettingsAppliedCard.vue', ['results']],
    ['apps/web/src/experiments/SpendingCapField.vue', ['experiments']],
    ['apps/api/src/judge/score-versions.ts', ['reviews', 'results', 'reports']],
  ])
    assert.deepEqual(affected(file, tests), tags);
});
