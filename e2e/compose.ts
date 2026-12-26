import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

/** Runs Docker Compose on the platform this test run started. The environment names the project. */
export function compose(...args: string[]): void {
  execFileSync('docker', ['compose', ...args], { cwd: root, stdio: 'inherit' });
}

/** The address of the one published port. */
export function publishedAddress(): string {
  const args = ['compose', 'port', 'web', '8080'];
  const address = execFileSync('docker', args, { cwd: root, encoding: 'utf8' }).trim();
  return `http://127.0.0.1:${address.slice(address.lastIndexOf(':') + 1)}`;
}

/** What setup wrote when the platform started. */
export function setupLog(): string {
  const args = ['compose', 'logs', '--no-log-prefix', 'migrate'];
  return execFileSync('docker', args, { cwd: root, encoding: 'utf8' });
}
