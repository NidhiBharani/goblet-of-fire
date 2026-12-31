import { reusablePlatform } from './platform.ts';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  renameSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import {
  isEvalPart,
  harnessParts,
  selectChanges,
  inventory,
  modules,
  roles,
  isTest,
  testsOfParts,
} from './selection.ts';

process.chdir(resolve(import.meta.dirname, '../..'));
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trimEnd();
const commit = git('rev-parse', 'HEAD');
const clean = () => git('rev-parse', 'HEAD') === commit && !git('status', '--porcelain');
const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard')
  .split('\0')
  // Git still lists a file that was deleted and not yet committed.
  .filter((file) => file && existsSync(file));
const tests = inventory(files);
const harnesses = harnessParts(files);
const entries = testsOfParts(tests, harnesses);
const parts = [...new Set(['checks', ...entries.map((test) => test.part)])];
const store = join(process.env.GOF_RESULTS ?? '.scratch/results', commit);
const [mode = 'all', ...args] = process.argv.slice(2);
const preview = process.env.GOF_PLAN === '1';
type Command = [string, ...string[]];
type Status = 'running' | 'failed' | 'passed';
interface Result {
  commit: string;
  part: string;
  files: string[];
  status: Status;
  seconds: number;
  queued?: number;
}

function filesOf(part: string) {
  return entries.filter((t) => t.part === part).map((t) => t.file);
}
// A focused pass must never clear the failure of a wider selection.
function resultPath(part: string, files: string[]) {
  const subset =
    files.length === filesOf(part).length
      ? ''
      : '-' + createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16);
  return join(store, part + subset + '.json');
}
function records(): Result[] {
  if (!existsSync(store)) return [];
  return readdirSync(store)
    .filter((f) => f.endsWith('.json'))
    .map((name) => {
      const value: unknown = JSON.parse(readFileSync(join(store, name), 'utf8'));
      if (
        !isResult(value) ||
        value.commit !== commit ||
        !parts.includes(value.part) ||
        value.files.some((file) => !filesOf(value.part).includes(file))
      )
        throw Error('Invalid result ' + name);
      return value;
    });
}
function isResult(value: unknown): value is Result {
  if (!value || typeof value !== 'object') return false;
  return (
    'part' in value &&
    typeof value.part === 'string' &&
    'commit' in value &&
    typeof value.commit === 'string' &&
    'files' in value &&
    Array.isArray(value.files) &&
    value.files.every((file) => typeof file === 'string') &&
    'status' in value &&
    (value.status === 'running' || value.status === 'passed' || value.status === 'failed') &&
    'seconds' in value &&
    typeof value.seconds === 'number' &&
    (!('queued' in value) || typeof value.queued === 'number')
  );
}

function select() {
  const tags = new Set<string>();
  let checks = false;
  if (mode === 'module' || mode === 'journey') {
    const choices = mode === 'module' ? modules : roles;
    if (!args.length || args.some((name) => !choices.includes(name)))
      throw Error('Choose ' + choices.join(', '));
    for (const name of args) tags.add(name);
  } else if (mode === 'changed') {
    const base = git(
      'rev-parse',
      '--verify',
      '--end-of-options',
      (args[0] ?? 'origin/build/v1') + '^{commit}',
    );
    console.log('Changes since ' + base);
    const paths = new Set([
      ...git('diff', '--no-renames', '--name-only', '-z', base, '--').split('\0'),
      ...git('ls-files', '--others', '--exclude-standard', '-z').split('\0'),
    ]);
    const change = selectChanges(paths, tests, console.log);
    checks = change.checks;
    for (const tag of change.tags) tags.add(tag);
  } else if (mode === 'failed') {
    const failed = records().filter((r) => r.status === 'failed');
    return parts
      .filter((part) => failed.some((r) => r.part === part))
      .map((part) => ({
        part,
        files: filesOf(part).filter((file) => failed.some((r) => r.files.includes(file))),
      }));
  } else {
    const chosen =
      mode === 'all'
        ? parts
        : mode === 'tests'
          ? parts.slice(1)
          : [mode, ...args].flatMap((part) =>
              part === 'harness' ? ['harness-kit', ...harnesses] : [part],
            );
    for (const part of chosen)
      if (!parts.includes(part))
        throw Error('Unknown part ' + part + '. Choose ' + parts.join(', '));
    return [...new Set(chosen)].map((part) => ({
      part,
      files: filesOf(part),
    }));
  }
  console.log(
    'Selected:',
    ...tags,
    '\nLeft out:',
    ...[...modules, ...roles].filter((x) => !tags.has(x)),
  );
  return parts
    .map((part) => ({
      part,
      files: entries
        .filter(
          (t) =>
            t.part === part && (part === 'checks' ? checks : t.tags.some((tag) => tags.has(tag))),
        )
        .map((t) => t.file),
    }))
    .filter((item) => item.files.length || (checks && item.part === 'checks'));
}
function commands(part: string, files: string[]): Command[] {
  const pnpm = (...args: string[]): Command => ['pnpm', ...args];
  if (!files.length) throw Error('No files in ' + part);
  if (part === 'checks')
    return [
      ['node', '--test', ...files],
      ...['contracts:check', 'format:check', 'lint', 'types'].map((cmd) => pnpm(cmd)),
      pnpm('-r', 'build'),
    ];
  if (isEvalPart(part))
    return [
      [
        'uv',
        'run',
        '--directory',
        'eval',
        'pytest',
        '-p',
        'no:cacheprovider',
        '--durations=0',
        '--durations-min=0',
        ...(harnesses.includes(part) ? ['--harness', part.slice('harness-'.length)] : []),
        ...files.map((f) => f.slice('eval/'.length)),
      ],
    ];
  if (part === 'node') {
    const project = (file: string) => {
      const name = file.split('/')[1];
      if (!name) throw Error('Missing test project for ' + file);
      return name;
    };
    return [...new Set(files.map(project))].map((name) =>
      pnpm(
        '--filter',
        '@goblet/' + name,
        'exec',
        'vitest',
        'run',
        '--reporter=verbose',
        '--maxWorkers',
        '2',
        ...files.filter((file) => project(file) === name).map((file) => resolve(file)),
      ),
    );
  }
  if (part.startsWith('browser') || part === 'journeys') {
    return [
      pnpm(
        '--filter',
        '@goblet/e2e',
        'exec',
        'playwright',
        'test',
        ...(part === 'browser-clean' ? ['--config', 'clean-clone.config.ts'] : []),
        ...files.map((file) => '/' + file.slice(4).replaceAll('.', '\\.') + '$'),
      ),
    ];
  }
  const api = (...args: string[]) => pnpm('--filter', '@goblet/api', ...args);
  const trials = part.startsWith('trials');
  return [
    ...(trials ? [] : [api('build')]),
    api(
      'exec',
      'vitest',
      'run',
      '--project',
      trials ? 'trials' : 'api',
      '--maxWorkers',
      trials ? '1' : '2',
      '--reporter=verbose',
      ...files.map((file) => resolve(file)),
    ),
  ];
}

function summary() {
  console.log('Results for', commit);
  const results = records();
  for (const part of parts) {
    const outcomes = results.filter((r) => r.part === part);
    if (!outcomes.length) console.log(part, 'unrun');
    for (const { status, files, seconds, queued } of outcomes) {
      console.log(
        part,
        status,
        `${String(seconds)}s`,
        queued === undefined ? '' : `(queued ${String(queued)}s)`,
        files.length === filesOf(part).length ? 'full' : 'selection ' + files.join(', '),
      );
    }
  }
}

// This subprocess holds one lane across all commands of a part.
function execute(part: string, files: string[]) {
  // Each trials part owns a new platform. A fresh database and service state
  // separate files. The interruption test owns its image and volume lifecycle.
  const reuse = part.startsWith('trials') && !files.includes('apps/api/test/interrupted.test.ts');
  const scope = reuse ? randomBytes(10).toString('hex') : '';
  try {
    return executeCommands(part, files, scope);
  } finally {
    if (scope) reusablePlatform('down', {}, scope);
  }
}
function executeCommands(part: string, files: string[], scope: string) {
  for (const [exe, ...argv] of commands(part, files)) {
    const result = spawnSync(exe, argv, {
      stdio: 'inherit',
      env: {
        ...process.env,
        GOF_REUSE: scope ? 'part' : '',
        GOF_PLATFORM_SCOPE: scope,
        RECORD_DEMO: '',
        GOF_TIMES: '1',
      },
    });
    if (result.error) console.error(result.error.message);
    if (result.status !== 0) return false;
  }
  return true;
}
function reusePlatform([kind, ...args]: string[]) {
  if (!kind || !['browser', 'trials'].includes(kind) || !args.length)
    throw Error('Choose browser or trials and give a test filter');
  const command =
    kind === 'browser'
      ? ['@goblet/e2e', 'exec', 'playwright', 'test']
      : [
          '@goblet/api',
          'exec',
          'vitest',
          'run',
          '--project',
          'trials',
          '--maxWorkers',
          '1',
          '--reporter=verbose',
        ];
  if (preview) {
    console.log('pnpm --filter', ...command, ...args);
    return;
  }
  const result = spawnSync('pnpm', ['--filter', ...command, ...args], {
    stdio: 'inherit',
    env: { ...process.env, GOF_REUSE: '1', GOF_TIMES: '1' },
  });
  process.exitCode = result.status ?? 1;
}

function run() {
  if (mode === 'reuse') {
    reusePlatform(args);
    return;
  }
  // CI runs each of these as a job of its own.
  if (mode === 'parts') {
    console.log(JSON.stringify(parts));
    return;
  }
  if (mode === 'summary') {
    summary();
    return;
  }
  if (mode === '--execute') {
    const [part, ...selection] = args;
    if (!part || !parts.includes(part) || selection.some((file) => !filesOf(part).includes(file)))
      throw Error('Invalid selection');
    // The gate inherits this pipe from the parent. Report acquisition time
    // separately from the time spent actually running this part.
    if (process.env.GOF_LANE_CLOCK === '1') writeSync(3, String(Date.now()));
    if (!execute(part, selection)) process.exitCode = 1;
    return;
  }
  const plan = select();
  console.log(
    'Run:',
    ...plan.map((t) => t.part),
    '\nOmit:',
    ...parts.filter((p) => !plan.some((t) => t.part === p)),
  );
  for (const { part, files } of plan) console.log(part, files.join(' '));
  if (preview) return;
  const missing = files.filter((file) => isTest(file) && !tests.has(file));
  if (missing.length)
    throw Error('Add tests to packages/testing/selection.ts: ' + missing.join(', '));
  const record = clean();
  if (!record) console.log('Dirty tree, results will not be recorded.');
  for (const { part, files } of plan) {
    const requested = Date.now();
    let start = requested;
    function save(status: Status) {
      const seconds = Math.round((Date.now() - start) / 100) / 10;
      const queued = Math.round((start - requested) / 100) / 10;
      console.log(part, status, `${String(seconds)}s`, `(queued ${String(queued)}s)`);
      if (!record || !clean()) return;
      mkdirSync(store, { recursive: true });
      const path = resultPath(part, files);
      if (status === 'passed')
        for (const old of records()) {
          if (
            old.part === part &&
            old.status !== 'running' &&
            old.files.every((file) => files.includes(file))
          ) {
            const oldPath = resultPath(part, old.files);
            if (oldPath !== path) rmSync(oldPath, { force: true });
          }
        }
      const temp = `${path}.${String(process.pid)}`;
      writeFileSync(temp, JSON.stringify({ commit, part, files, status, seconds, queued }));
      renameSync(temp, path);
    }
    const gate = process.env.GOF_LANE;
    let ok;
    if (gate) {
      const child = spawnSync(
        gate,
        ['--lane', part, process.execPath, import.meta.filename, '--execute', part, ...files],
        {
          stdio: ['inherit', 'inherit', 'inherit', 'pipe'],
          env: { ...process.env, GOF_LANE_CLOCK: '1' },
        },
      );
      if (child.error) console.error(child.error.message);
      else start = Number(child.output[3]?.toString()) || Date.now();
      ok = child.status === 0;
    } else ok = execute(part, files);
    save(ok ? 'passed' : 'failed');
    if (!ok) process.exitCode = 1;
  }
  if (record) summary();
}
run();
