import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseHarnessManifest } from '@goblet/contracts';
import { expect, test } from '@playwright/test';
import { runnerImages } from '../compose.js';

const harnesses = resolve(import.meta.dirname, '../../python/harnesses');

test('the start builds the runner image of every harness folder', () => {
  const tag = process.env['IMAGE_TAG'] ?? '';
  const named = globSync('*/manifest.json', { cwd: harnesses }).map((file) => {
    const manifest: unknown = JSON.parse(readFileSync(resolve(harnesses, file), 'utf8'));
    return `${parseHarnessManifest(manifest).image}:${tag}`;
  });

  expect(named).not.toHaveLength(0);
  expect(runnerImages(tag).sort()).toEqual(named.sort());
});
