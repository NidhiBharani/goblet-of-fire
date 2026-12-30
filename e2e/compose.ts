import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseHarnessManifest, type HarnessManifest } from '@goblet/contracts';
import { chatAndAttemptIds, tokenAndRuleProbe } from '@goblet/testing/platform';
import { z } from 'zod';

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
  const harnesses = resolve(root(), 'eval/harnesses');
  const files = globSync('*/manifest.json', { cwd: harnesses }).sort();
  const [first, ...others] = files
    .map((file) => parseHarnessManifest(JSON.parse(readFileSync(resolve(harnesses, file), 'utf8'))))
    .sort((a, b) => Number(b.default ?? false) - Number(a.default ?? false));
  if (!first) throw new Error(`No harness in ${harnesses}`);
  return [first, ...others];
}

/** The folder of a harness, by its name. */
export function harnessFolder(name: string): string {
  return resolve(root(), 'eval/harnesses', name);
}

const adapterEntry = z.object({
  label: z.string(),
  settings: z.object({ memory_mode: z.object({ reason: z.string().optional() }) }),
});

/** What the adapter of a harness says of itself, as far as it is read here. */
export function capabilities(name: string): z.infer<typeof adapterEntry> {
  const file = resolve(harnessFolder(name), 'capabilities.json');
  return adapterEntry.parse(JSON.parse(readFileSync(file, 'utf8')));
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
 * What there still is of any trial or chat: containers, networks, gateway tokens and egress proxy
 * rules.
 */
export function leftBehind(): string[] {
  const { containers, networks } = trialParts(process.env['COMPOSE_PROJECT_NAME'] ?? '');
  const ids = query(chatAndAttemptIds);
  if (ids.length === 0) throw new Error('No trial or chat has run');
  const args = ['compose', ...tokenAndRuleProbe(ids)];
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
