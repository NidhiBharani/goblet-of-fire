import { spawnSync } from 'node:child_process';
const [kind, ...args] = process.argv.slice(2);
if (!['browser', 'trials'].includes(kind) || !args.length)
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
const result = spawnSync('pnpm', ['--filter', ...command, ...args], {
  stdio: 'inherit',
  env: { ...process.env, GOF_REUSE: '1', GOF_TIMES: '1' },
});
process.exitCode = result.status ?? 1;
