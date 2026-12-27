import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseHarnessManifest, type HarnessManifest } from '@goblet/contracts';

/** Where the platform's Compose file is: this repo, or the copy of it a test run started. */
const root = () => process.env['PLATFORM_FOLDER'] ?? resolve(import.meta.dirname, '..');

/** Runs Docker Compose on the platform this test run started. The environment names the project. */
export function compose(...args: string[]): void {
  execFileSync('docker', ['compose', ...args], { cwd: root(), stdio: 'inherit' });
}

/**
 * Runs SQL on the platform's database, for what no route lists. It returns the rows. The short `-T`
 * works in every version of Compose; the long form of it is spelled differently in some.
 */
export function query(sql: string): string[] {
  const psql = ['psql', '--username', 'goblet', '--set', 'ON_ERROR_STOP=1', '--quiet'];
  const args = ['compose', 'exec', '-T', 'postgres', ...psql, '--tuples-only', '--no-align'];
  return linesOf(execFileSync('docker', args, { cwd: root(), input: sql, encoding: 'utf8' }));
}

/** The address Docker assigned to a published port. */
export function publishedAddress(service = 'web', port = '8080'): string {
  const args = ['compose', 'port', service, port];
  const address = execFileSync('docker', args, { cwd: root(), encoding: 'utf8' }).trim();
  return `http://127.0.0.1:${address.slice(address.lastIndexOf(':') + 1)}`;
}

/** The services that have a container, running or not. */
export function services(): string[] {
  const args = ['compose', 'ps', '--all', '--format', '{{.Service}}'];
  return linesOf(execFileSync('docker', args, { cwd: root(), encoding: 'utf8' }));
}

/** What setup wrote when the platform started. */
export function setupLog(): string {
  const args = ['compose', 'logs', '--no-log-prefix', 'migrate'];
  return execFileSync('docker', args, { cwd: root(), encoding: 'utf8' });
}

/** The manifest of every harness folder, by folder name. The sample config uses the default. */
export function manifests(): [HarnessManifest, ...HarnessManifest[]] {
  const harnesses = resolve(root(), 'python/harnesses');
  const files = globSync('*/manifest.json', { cwd: harnesses }).sort();
  const [first, ...others] = files
    .map((file) => parseHarnessManifest(JSON.parse(readFileSync(resolve(harnesses, file), 'utf8'))))
    .sort((a, b) => Number(b.default ?? false) - Number(a.default ?? false));
  if (!first) throw new Error(`No harness in ${harnesses}`);
  return [first, ...others];
}

/** What people call a harness: the label its adapter gives itself. */
export function harnessLabel(name: string): string {
  const file = resolve(root(), 'python/harnesses', name, 'capabilities.json');
  const adapter: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (adapter && typeof adapter === 'object' && 'label' in adapter) return String(adapter.label);
  throw new Error(`No label in ${file}`);
}

/** The runner images the start built, which carry the tag this test run gave them. */
export function runnerImages(tag: string): string[] {
  // An image's name is whatever its harness's manifest says, with or without a slash.
  const filters = [`*:${tag}`, `*/*:${tag}`].flatMap((name) => ['--filter', `reference=${name}`]);
  const args = ['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}', ...filters];
  return linesOf(execFileSync('docker', args, { encoding: 'utf8' }));
}

/** The ids of the containers and networks of trials, which are not in the Compose file. */
function trialParts(project: string): { containers: string[]; networks: string[] } {
  const filter = ['--quiet', '--filter', `label=goblet.platform=${project}`];
  const list = (...args: string[]) =>
    linesOf(execFileSync('docker', [...args, ...filter], { encoding: 'utf8' }));
  return { containers: list('ps', '--all'), networks: list('network', 'ls') };
}

/**
 * Prints each attempt the model gateway or the egress proxy still knows, by its token or its rule.
 * Only the orchestrator reaches both, so this runs there.
 */
const FIND_TOKENS_AND_RULES = `
  const { GATEWAY_CONTROL_URL, EGRESS_CONTROL_URL } = process.env;
  for (const id of process.argv.slice(1)) {
    const token = await fetch(GATEWAY_CONTROL_URL + '/attempts/' + id);
    if (token.status !== 404) console.log('token of ' + id);
    const rule = await fetch(EGRESS_CONTROL_URL + '/rules/' + id + '/requests');
    if (rule.status !== 404) console.log('rule of ' + id);
  }`;

/** What there still is of any trial: containers, networks, gateway tokens and egress proxy rules. */
export function leftBehind(): string[] {
  const { containers, networks } = trialParts(process.env['COMPOSE_PROJECT_NAME'] ?? '');
  const attempts = query('SELECT "id" FROM "Attempt"');
  if (attempts.length === 0) throw new Error('No trial has run');
  const node = ['node', '--input-type=module', '--eval', FIND_TOKENS_AND_RULES, '--', ...attempts];
  const args = ['compose', 'exec', '-T', 'orchestrator', ...node];
  return [
    ...containers.map((id) => `container ${id}`),
    ...networks.map((id) => `network ${id}`),
    ...linesOf(execFileSync('docker', args, { cwd: root(), encoding: 'utf8' })),
  ];
}

/** Removes the containers and networks of trials, which are not in the Compose file. */
export function removeTrials(project: string): void {
  const { containers, networks } = trialParts(project);
  if (containers.length > 0) execFileSync('docker', ['rm', '--force', '--volumes', ...containers]);
  if (networks.length > 0) execFileSync('docker', ['network', 'rm', ...networks]);
}

/** Removes the runner images. `down --rmi local` leaves them, as they belong to no service. */
export function removeRunnerImages(tag: string): void {
  const images = runnerImages(tag);
  if (images.length > 0) execFileSync('docker', ['image', 'rm', ...images], { stdio: 'inherit' });
}

function linesOf(text: string): string[] {
  return text.split('\n').filter(Boolean);
}
