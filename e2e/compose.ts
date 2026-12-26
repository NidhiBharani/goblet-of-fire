import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/** Where the platform's Compose file is: this repo, or the copy of it a test run started. */
const root = () => process.env['PLATFORM_FOLDER'] ?? resolve(import.meta.dirname, '..');

/** Runs Docker Compose on the platform this test run started. The environment names the project. */
export function compose(...args: string[]): void {
  execFileSync('docker', ['compose', ...args], { cwd: root(), stdio: 'inherit' });
}

/** Runs SQL on the platform's database, for what no route can make yet. */
export function query(sql: string): void {
  const psql = ['psql', '--username', 'goblet', '--set', 'ON_ERROR_STOP=1', '--quiet'];
  const args = ['compose', 'exec', '--no-tty', 'postgres', ...psql];
  execFileSync('docker', args, { cwd: root(), input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
}

/** The address of the one published port. */
export function publishedAddress(): string {
  const args = ['compose', 'port', 'web', '8080'];
  const address = execFileSync('docker', args, { cwd: root(), encoding: 'utf8' }).trim();
  return `http://127.0.0.1:${address.slice(address.lastIndexOf(':') + 1)}`;
}

/** The services that have a container, running or not. */
export function services(): string[] {
  const args = ['compose', 'ps', '--all', '--format', '{{.Service}}'];
  return execFileSync('docker', args, { cwd: root(), encoding: 'utf8' }).split('\n').filter(Boolean);
}

/** What setup wrote when the platform started. */
export function setupLog(): string {
  const args = ['compose', 'logs', '--no-log-prefix', 'migrate'];
  return execFileSync('docker', args, { cwd: root(), encoding: 'utf8' });
}

/** The runner images the start built, which carry the tag this test run gave them. */
export function runnerImages(tag: string): string[] {
  // An image's name is whatever its harness's manifest says, with or without a slash.
  const filters = [`*:${tag}`, `*/*:${tag}`].flatMap((name) => ['--filter', `reference=${name}`]);
  const args = ['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}', ...filters];
  return execFileSync('docker', args, { encoding: 'utf8' }).split('\n').filter(Boolean);
}

/** Removes the containers and networks of trials, which are not in the Compose file. */
export function removeTrials(project: string): void {
  const filter = ['--quiet', '--filter', `label=goblet.platform=${project}`];
  const list = (...args: string[]) =>
    execFileSync('docker', [...args, ...filter], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean);
  const containers = list('ps', '--all');
  if (containers.length > 0) execFileSync('docker', ['rm', '--force', '--volumes', ...containers]);
  const networks = list('network', 'ls');
  if (networks.length > 0) execFileSync('docker', ['network', 'rm', ...networks]);
}

/** Removes the runner images. `down --rmi local` leaves them, as they belong to no service. */
export function removeRunnerImages(tag: string): void {
  const images = runnerImages(tag);
  if (images.length > 0) execFileSync('docker', ['image', 'rm', ...images], { stdio: 'inherit' });
}
