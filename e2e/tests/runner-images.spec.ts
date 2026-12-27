import { expect, test } from '@playwright/test';
import { manifests, runnerImages } from '../compose.js';

test('the start builds the runner image of every harness folder', () => {
  const tag = process.env['IMAGE_TAG'] ?? '';

  expect(runnerImages(tag).sort()).toEqual(
    [
      `test-runner:${tag}`,
      ...manifests().flatMap(({ image, version, other_versions }) => [
        `${image}:${tag}`,
        ...[version, ...(other_versions ?? [])].map(
          (release) => `${image}-${release.replaceAll(/[^a-z0-9.]/g, '-')}:${tag}`,
        ),
      ]),
    ].sort(),
  );
});
