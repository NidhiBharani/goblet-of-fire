import { basename } from 'node:path';
import { performance } from 'node:perf_hooks';
import { beforeAll, beforeEach, afterAll } from 'vitest';
import { report } from './test-clock.js';

let file = '';
let suiteStart = 0;
beforeAll(() => {
  suiteStart = performance.now();
});
beforeEach(({ task }) => {
  file = basename(task.file.filepath);
  const start = performance.now();
  return () => {
    report(file, task.name, start);
  };
});
afterAll(() => {
  if (file) report(file, 'file total', suiteStart);
});
