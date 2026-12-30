import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
function git(...args: string[]) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();
}
// The Git directory is private to this checkout, outside the Docker build context.
function stateFile(scope: string) {
  if (scope && !/^[0-9a-f]{20}$/.test(scope)) throw Error('Invalid test scope');
  return join(
    git('rev-parse', '--absolute-git-dir'),
    scope ? 'test-part-' + scope + '.json' : 'test-platform.json',
  );
}
const secret = () => randomBytes(16).toString('hex');

/** What every platform started for tests has, whatever starts it. No test calls a real model. */
export const testEnvironment = {
  // A developer's own .env must not change what is tested.
  COMPOSE_DISABLE_ENV_FILE: '1',
  ADMIN_EMAIL: 'mara@shop.example',
  PUBLIC_URL: 'http://localhost:8080',
  // Docker picks the ports, so platforms on one machine never meet.
  WEB_PORT: '0',
  INBOX_PORT: '0',
  TEST_TASKS: '1',
  CANNED_MODEL: '1',
  OPENAI_API_KEY: '',
  ALLOW_LIVE_MODEL_CALLS: '0',
  PROXY_LINK_KEY: '',
  PROXY_LINK_URL: '',
};

/**
 * Where the stand-in sites of one test run are: 16 addresses in 198.18.0.0/15, which is kept for
 * tests and is no part of the internet. Runs on one machine need networks that do not overlap. The
 * last 256 are for addresses with nothing at them.
 */
export function pickStandInNetwork(): string {
  const offset = randomInt(2 ** 13 - 16) * 16;
  return `198.${String(18 + (offset >> 16))}.${String((offset >> 8) & 255)}.${String(offset & 255)}/28`;
}

/** SQL for the ids that may have a gateway token or an egress rule: every attempt and every chat. */
export const chatAndAttemptIds = 'SELECT "id" FROM "Attempt" UNION ALL SELECT "id" FROM "Chat"';

const FIND_TOKENS_AND_RULES = `
  const { GATEWAY_CONTROL_URL, EGRESS_CONTROL_URL } = process.env;
  for (const id of process.argv.slice(1)) {
    const token = await fetch(GATEWAY_CONTROL_URL + '/attempts/' + id);
    if (token.status !== 404) console.log('token of ' + id);
    const rule = await fetch(EGRESS_CONTROL_URL + '/rules/' + id + '/requests');
    if (rule.status !== 404) console.log('rule of ' + id);
  }`;

/**
 * The Docker Compose arguments that print each of these ids the model gateway or the egress proxy
 * still knows. Only the orchestrator reaches both, so it runs there.
 */
export function tokenAndRuleProbe(ids: string[]): string[] {
  const node = ['node', '--input-type=module', '--eval', FIND_TOKENS_AND_RULES, '--', ...ids];
  return ['exec', '-T', 'orchestrator', ...node];
}

function create(): State {
  return {
    project: 'gof-suite-' + randomBytes(8).toString('hex'),
    database: secret(),
    accounts: secret(),
    subnet: pickStandInNetwork(),
    hashes: {},
  };
}
interface State {
  project: string;
  database: string;
  accounts: string;
  subnet: string;
  hashes: Record<string, string>;
}
function read(path: string): State {
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (
    !value ||
    typeof value !== 'object' ||
    !('project' in value) ||
    typeof value.project !== 'string' ||
    !/^gof-suite-[a-f0-9]{16}$/.test(value.project) ||
    !('database' in value) ||
    typeof value.database !== 'string' ||
    !('accounts' in value) ||
    typeof value.accounts !== 'string' ||
    !('subnet' in value) ||
    typeof value.subnet !== 'string' ||
    !('hashes' in value) ||
    !value.hashes ||
    typeof value.hashes !== 'object'
  )
    throw Error('Invalid platform state');
  const hashes: Record<string, string> = {};
  for (const [name, hash] of Object.entries(value.hashes))
    if (typeof hash === 'string') hashes[name] = hash;
  return {
    project: value.project,
    database: value.database,
    accounts: value.accounts,
    subnet: value.subnet,
    hashes,
  };
}

export function timed<T>(label: string, run: () => T): T {
  const start = performance.now();
  try {
    return run();
  } finally {
    if (process.env['GOF_TIMES'])
      console.log(label + ' (ms)', Math.round(performance.now() - start));
  }
}

function inputs(tasks: string) {
  const groups: Record<string, RegExp> = {
    api: /^(apps\/api\/(src|prisma|demo)\/|eval\/harnesses\/[^/]+\/(manifest|kit-results|capabilities|normalization|test-tasks)\.json|docs\/reference\/capability-map\/)/,
    web: /^apps\/(web\/|api\/src\/)/,
    gateway: /^apps\/gateway\//,
    'egress-proxy': /^apps\/egress-proxy\//,
    'canned-model': /^(apps\/canned-model\/|eval\/harnesses\/[^/]+\/scripts\/)/,
    grading: /^eval\/(grading\/|contracts\/|Dockerfile|pyproject.toml|uv.lock|.dockerignore)/,
    'test-runner': /^eval\/(Dockerfile|run_checks\.py|\.dockerignore)$/,
    seed: /^(compose.yaml|apps\/api\/test\/compose.yaml)/,
  };
  const common =
    /^(Dockerfile|\.dockerignore|packages\/(contracts\/|testing\/package\.json)|package.json|pnpm-|tsconfig|apps\/[^/]+\/(package.json|tsconfig|prisma.config))/;
  const files = git('ls-files', '--cached', '--others', '--exclude-standard', '-z')
    .split('\0')
    .filter((f) => (f && !/(?:^|\/)(test|tests)\//.test(f)) || f === 'apps/api/test/compose.yaml')
    .sort();
  const harnesses = files
    .filter(
      (file) =>
        /^eval\/harnesses\/[^/]+\/manifest\.json$/.test(file) && existsSync(join(root, file)),
    )
    .map((file) => dirname(file));
  // The runner base is shared. Each adapter image has its own context. Test
  // questions, scripts and kit results belong to the API and canned model.
  for (const path of harnesses) {
    groups[path] =
      /^eval\/(runner\/|contracts\/|Dockerfile|pyproject\.toml|uv\.lock|\.dockerignore)/;
  }
  const hashes: Record<string, string> = {};
  for (const [name, rule] of Object.entries(groups)) {
    const hash = createHash('sha256');
    if (name === 'seed') hash.update(tasks);
    const adapter = harnesses.includes(name);
    for (const file of files) {
      const adapterFile =
        adapter &&
        file.startsWith(name + '/') &&
        !/\/(scripts\/|test-tasks\.json|kit-results\.json|README\.md)/.test(file);
      const shared =
        !adapter && !['grading', 'test-runner', 'seed'].includes(name) && common.test(file);
      if (!rule.test(file) && !adapterFile && !shared) continue;
      if (existsSync(join(root, file)))
        hash
          .update(file)
          .update('\0')
          .update(readFileSync(join(root, file)));
    }
    hashes[name] = hash.digest('hex');
  }
  return hashes;
}

export function reusablePlatform(
  action: 'up' | 'reset' | 'down',
  settings: Record<string, string> = {},
  scope = '',
  observe?: (phase: 'build' | 'start', start: number, end: number) => void,
) {
  const path = stateFile(scope);
  if (action === 'reset' && !existsSync(path))
    throw Error('Start this worktree with pnpm platform:up first');
  const state = existsSync(path) ? read(path) : create();
  const env = {
    ...settings,
    ...testEnvironment,
    TEST_TASKS: settings['TEST_TASKS'] ?? testEnvironment.TEST_TASKS,
    COMPOSE_PROJECT_NAME: state.project,
    IMAGE_TAG: state.project,
    COMPOSE_FILE: 'compose.yaml:apps/api/test/compose.yaml',
    POSTGRES_PASSWORD: state.database,
    STAND_IN_NETWORK: state.subnet,
    TEST_ACCOUNTS_PASSWORD: state.accounts,
  };
  function docker(...args: string[]) {
    return execFileSync('docker', args, {
      cwd: root,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      stdio: 'pipe',
      maxBuffer: 50000000,
    }).trim();
  }
  const compose = (...args: string[]) => docker('compose', ...args);
  const sql = (statement: string) =>
    compose(
      'exec',
      '-T',
      'postgres',
      'psql',
      '-U',
      'goblet',
      '-d',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      statement,
    );
  function removeTrials() {
    const filter = ['-q', '--filter', 'label=goblet.platform=' + state.project];
    const ids = docker('ps', '-a', ...filter)
      .split('\n')
      .filter(Boolean);
    if (ids.length) docker('rm', '-fv', ...ids);
    const networks = docker('network', 'ls', ...filter)
      .split('\n')
      .filter(Boolean);
    // An interrupted trial leaves the gateway in its network, which cannot be removed until it has left.
    for (const network of networks) {
      const members = docker(
        'network',
        'inspect',
        '-f',
        '{{range .Containers}}{{.Name}} {{end}}',
        network,
      );
      for (const name of members.split(' ').filter(Boolean))
        docker('network', 'disconnect', '--force', network, name);
    }
    if (networks.length) docker('network', 'rm', ...networks);
  }
  if (action === 'down') {
    if (!existsSync(path)) return env;
    // Stop the only service able to launch a new trial before removing
    // the trial containers and the networks on which Compose depends.
    compose('stop', '-t', '0', 'orchestrator');
    removeTrials();
    compose('down', '--volumes', '--remove-orphans', '--rmi', 'local', '--timeout', '5');
    const images = docker('image', 'ls', '--format', '{{.Repository}}:{{.Tag}}')
      .split('\n')
      .filter((i) => i.endsWith(':' + state.project));
    if (images.length) docker('image', 'rm', ...images);
    if (docker('ps', '-aq', '--filter', 'label=com.docker.compose.project=' + state.project))
      throw Error('Platform containers still present');
    rmSync(path);
    return env;
  }
  const hashes = inputs(env.TEST_TASKS);
  const changed = Object.keys(hashes).filter((key) => hashes[key] !== state.hashes[key]);
  const initialize =
    changed.some((key) => ['seed', 'api'].includes(key)) ||
    !compose('ps', '-q', 'postgres') ||
    // Rebuilding the stack in an interruption test replaces the migration
    // log. Only the original log has the password link for the snapshot.
    state.hashes['migrateId'] !== compose('ps', '-aq', 'migrate');
  const save = () => {
    writeFileSync(path, JSON.stringify(state), { mode: 0o600 });
  };
  save();
  if (initialize && compose('ps', '-aq')) {
    compose('stop', '-t', '0', 'orchestrator');
    removeTrials();
    compose('down', '--volumes', '--remove-orphans', '--timeout', '5');
  }
  const adapters = changed
    .filter((key) => key.startsWith('eval/harnesses/'))
    .map((key) => key.split('/')[2] ?? '');
  const services = changed.filter(
    (key) => !key.includes('/') && !['test-runner', 'seed'].includes(key),
  );
  if (services.includes('api')) services.push('migrate', 'orchestrator');
  if (services.includes('web')) services.push('stand-in-sites');
  const buildStart = performance.now();
  if (services.length) timed('build ' + services.join(' '), () => compose('build', ...services));
  if (changed.includes('test-runner'))
    timed('build test-runner', () =>
      docker('build', '--target', 'test-runner', '--tag', 'test-runner:' + state.project, 'eval/'),
    );
  if (adapters.length)
    timed('build runners ' + adapters.join(' '), () =>
      execFileSync('eval/runner/build-images', [state.project, ...adapters], {
        cwd: root,
        stdio: 'pipe',
        maxBuffer: 50000000,
      }),
    );
  if (services.length || adapters.length || changed.includes('test-runner'))
    observe?.('build', buildStart, performance.now());
  const start = performance.now();
  timed(initialize ? 'start' : 'reset', () => {
    if (initialize) {
      // Only the API and its dependencies are needed for the snapshot.
      // Starting the orchestrator with dependencies would ask the Compose
      // provider to rebuild every runner again.
      compose('up', '--wait', '--wait-timeout', '180', 'api');
      compose('stop', '-t', '0', 'api');
      sql('CREATE DATABASE pristine TEMPLATE goblet');
    } else {
      // No queue consumer or SQL connection can observe the restore. Restart the
      // services with in-memory state, including the inbox and canned model.
      compose(
        'stop',
        '-t',
        '0',
        'api',
        'orchestrator',
        'gateway',
        'egress-proxy',
        'canned-model',
        'mailpit',
      );
      removeTrials();
      sql('DROP DATABASE IF EXISTS goblet WITH (FORCE)');
      sql('CREATE DATABASE goblet TEMPLATE pristine');
      compose('exec', '-T', 'redis', 'redis-cli', 'FLUSHALL');
    }
    compose(
      'up',
      '--no-deps',
      '--wait',
      '--wait-timeout',
      '180',
      'gateway',
      'egress-proxy',
      'canned-model',
      'mailpit',
      'grading',
      'stand-in-sites',
      'docker-proxy',
      'api',
      'orchestrator',
      'web',
    );
  });
  observe?.('start', start, performance.now());
  hashes['migrateId'] = compose('ps', '-aq', 'migrate');
  state.hashes = hashes;
  save();
  return env;
}
if (import.meta.main) {
  const action = process.argv[2];
  if (action !== 'up' && action !== 'down') throw Error('Expected up or down');
  reusablePlatform(action, { PROXY_FAULTS_BEFORE_PAUSE: '10', WIDEST_NETWORK_POLICY: 'limited' });
}
