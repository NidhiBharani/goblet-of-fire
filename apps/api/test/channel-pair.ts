import { modelSchema } from '../src/models/models.schema.js';
import {
  harnessBuildListSchema,
  modelConfigVersionSchema,
  harnessConfigVersionSchema,
} from '../src/configs/config.schema.js';
import type { Visitor } from './platform.js';

export async function channelPair(
  admin: Visitor,
  project: string,
  name: string,
  buildName = 'hermes',
  settings: { memoryMode?: 'on' | 'off'; instructions?: string } = {},
  version?: string,
) {
  const models = modelSchema.array().parse((await admin.call('GET', '/api/model-entries')).body);
  const entry = models.find((m) => m.name === 'deepseek-v4-pro') ?? models[0];
  const build = harnessBuildListSchema
    .parse((await admin.call('GET', '/api/harness-builds')).body)
    .find((b) => b.name === buildName && (!version || b.version === version));
  if (!entry || !build) throw new Error('Missing test model or build');
  const reason = 'Test channel selections';
  const model = modelConfigVersionSchema.parse(
    (
      await admin.call('POST', project + '/model-configs', {
        name,
        reason,
        modelEntryVersionId: entry.currentVersion.id,
      })
    ).body,
  );
  const harness = harnessConfigVersionSchema.parse(
    (
      await admin.call('POST', project + '/harness-configs', {
        name,
        reason,
        harnessBuildId: build.id,
        settings,
      })
    ).body,
  );
  return {
    model,
    harness,
    pair: { modelConfigVersionId: model.versionId, harnessConfigVersionId: harness.versionId },
  };
}
