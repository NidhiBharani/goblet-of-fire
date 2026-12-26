import { expect, test } from '@playwright/test';
import { manifests, runnerImages } from '../compose.js';

test('the start builds the runner image of every harness folder', () => {
  const tag = process.env['IMAGE_TAG'] ?? '';

  expect(runnerImages(tag).sort()).toEqual(
    manifests()
      .map(({ image }) => `${image}:${tag}`)
      .sort(),
  );
});
