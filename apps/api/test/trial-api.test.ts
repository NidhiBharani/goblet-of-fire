import { adapterListSchema } from '../src/adapters/adapter.schema.js';

import {
  configVersionListSchema,
  configVersionSchema,
  harnessBuildListSchema,
} from '../src/configs/config.schema.js';
import { expect, test, WholePlatform } from './whole-platform.js';

test(
  'the trial API runs and reads Order total on every installed harness without memory',
  { timeout: 600_000 },
  async () => {
    const platform = await WholePlatform.start();
    try {
      const project = `/api/projects/${platform.project}`;
      const builds = harnessBuildListSchema.parse(
        (await platform.admin.call('GET', '/api/harness-builds')).body,
      );
      const versions = configVersionListSchema.parse(
        (await platform.admin.call('GET', `${project}/config-versions`)).body,
      );
      const sample = versions.find((version) => version.name === 'House config');
      if (!sample) throw new Error('Missing sample config');

      let taskVersionId: string | undefined;
      const adapters = adapterListSchema.parse(
        (await platform.admin.call('GET', '/api/adapters')).body,
      );
      const names = adapters
        .filter((a) => a.settings.settings.memory_mode?.support === 'no')
        .map((a) => a.name);
      expect(names.length).toBeGreaterThanOrEqual(2);
      for (const harness of names) {
        const build = builds.find((candidate) => candidate.name === harness);
        if (!build) throw new Error(`Missing installed build for ${harness}`);
        const refused = await platform.admin.call('POST', project + '/configs', {
          name: 'Unsupported memory ' + harness,
          harnessBuildId: build.id,
          modelEntryId: sample.modelEntryId,
          settings: { memoryMode: 'on' },
          reason: 'Check memory support',
        });
        const memoryReason: unknown = expect.stringMatching(/memory/i);
        expect(refused).toMatchObject({
          status: 400,
          body: {
            refusals: [{ setting: 'memoryMode', reason: memoryReason }],
          },
        });
        const created = await platform.admin.call('POST', `${project}/configs`, {
          name: `Order total with ${harness}`,
          harnessBuildId: build.id,
          modelEntryId: sample.modelEntryId,
          settings: { ...sample.settings, memoryMode: 'off' },
          reason: 'Compare the same task across harnesses',
        });
        expect(created.status).toBe(201);
        const config = configVersionSchema.parse(created.body);
        expect(config.harness.name).toBe(harness);

        const trial = await platform.runTrial('Order total', config.name);
        taskVersionId ??= trial.task.versionId;
        expect(trial.task.versionId).toBe(taskVersionId);
        expect(trial.config.versionId).toBe(config.versionId);
        expect(trial.result).toBe('passed');
        const attempt = trial.attempts.at(-1);
        expect(attempt?.output?.finalAnswer).toBe('The total is 42.');
        expect(attempt?.trace).toContainEqual(
          expect.objectContaining({ type: 'session_started', harness_version: build.version }),
        );
      }
    } finally {
      await platform.stop();
    }
  },
);
