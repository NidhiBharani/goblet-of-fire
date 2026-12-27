import {
  configVersionListSchema,
  configVersionSchema,
  harnessBuildListSchema,
} from '../../../../apps/api/src/configs/config.schema.js';
import { expect, test, WholePlatform } from '../../../../apps/api/test/whole-platform.js';

test('the trial API runs and reads Order total on Pi and OpenCode', { timeout: 600_000 }, async () => {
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
    for (const harness of ['pi', 'opencode']) {
      const build = builds.find((candidate) => candidate.name === harness);
      if (!build) throw new Error(`Missing installed build for ${harness}`);
      const refused=await platform.admin.call('POST',project+'/configs',{name:'Unsupported memory '+harness,harnessBuildId:build.id,modelEntryId:sample.modelEntryId,settings:{memoryMode:'on'},reason:'Check memory support'});
      expect(refused).toMatchObject({status:400,body:{refusals:[{setting:'memoryMode',reason:expect.stringMatching(/memory/i)}]}});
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
});
