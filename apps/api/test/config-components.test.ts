import { expect, test } from 'vitest';
import { z } from 'zod';
import { modelSchema } from '../src/models/models.schema.js';
import { admin, anyId, make, named, read, sample } from './project-fixture.js';

const reason = 'Compare small outputs';
const saved = z.object({ versionId: z.guid(), configId: z.guid() });

async function parts() {
  const [entry] = modelSchema.array().parse(await read('/api/model-entries'));
  const build = named
    .array()
    .parse(await read('/api/harness-builds'))
    .find((b) => b.name === 'hermes');
  if (!entry || !build) throw new Error('Missing test model or build');
  return { entry, modelEntryVersionId: entry.currentVersion.id, harnessBuildId: build.id };
}

test('a project selects two independently saved versions with inline instructions', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  const model = await make(sample + '/model-configs', {
    name: 'Brief',
    modelEntryVersionId,
    reason,
    settings: { maxOutputTokens: 500 },
  });
  const harness = await make(sample + '/harness-configs', {
    name: 'Shop',
    harnessBuildId,
    reason,
    settings: { instructions: 'Check the receipt.', stepBudget: 8 },
  });
  expect(model).toMatchObject({
    number: 1,
    modelEntryVersionId,
    note: reason,
    ownerId: anyId,
    savedById: anyId,
    settings: { temperature: null, thinkingEffort: null, maxOutputTokens: 500 },
  });
  expect(harness).toMatchObject({
    number: 1,
    harnessBuildId,
    note: reason,
    ownerId: anyId,
    savedById: anyId,
    settings: {
      instructions: 'Check the receipt.',
      stepBudget: 8,
      skillVersionIds: [],
      seedMemoryVersionId: null,
    },
  });
  const pair = {
    modelConfigVersionId: saved.parse(model).versionId,
    harnessConfigVersionId: saved.parse(harness).versionId,
  };
  expect(await make(sample + '/resolve-config', pair)).toMatchObject({
    ...pair,
    modelEntryVersionId,
    harnessBuildId,
    modelSettings: { maxOutputTokens: 500 },
    harnessSettings: { instructions: 'Check the receipt.', stepBudget: 8 },
    versions: { modelEntryVersionId },
  });
});

test('both histories remain immutable and only one edit of the same base wins', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  for (const [kind, pin, settings] of [
    ['model', { modelEntryVersionId }, { maxOutputTokens: 256 }],
    ['harness', { harnessBuildId }, { stepBudget: 4 }],
  ] as const) {
    const path = sample + '/' + kind + '-configs';
    const versions = sample + '/' + kind + '-config-versions';
    const first = await make(path, { name: 'History', reason, ...pin });
    const base = saved.extend({ settings: z.record(z.string(), z.json()) }).parse(first);
    const detail = path + '/' + base.configId;
    const edit = (note: string) =>
      admin.call('POST', detail + '/versions', {
        ...pin,
        settings: { ...base.settings, ...settings },
        reason: note,
        baseVersionId: base.versionId,
      });
    const answers = await Promise.all([edit('Shorter'), edit('Smaller')]);
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
    const next = answers.find((a) => a.status === 201)?.body;
    expect(next).toMatchObject({ number: 2, startedFromId: base.versionId, ...pin, settings });
    expect(await read(versions + '/' + base.versionId)).toEqual(first);
    expect(await read(detail)).toMatchObject({ versions: [next, first] });
    expect(await read(versions)).toEqual(expect.arrayContaining([first, next]));
    expect(await read(path)).toContainEqual(next);
    expect(await read(path)).not.toContainEqual(first);
  }
});

test('effective identity ignores disabled skill selections while keeping distinct active setups', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  const model = saved.parse(
    await make(sample + '/model-configs', { name: 'Short', reason, modelEntryVersionId }),
  );
  const harness = saved.parse(
    await make(sample + '/harness-configs', { name: 'Defaults', reason, harnessBuildId }),
  );
  const skill = z
    .object({ versionId: z.guid() })
    .parse(
      await make(sample + '/skills', {
        reason,
        files: [
          {
            path: 'SKILL.md',
            content: '---\nname: shop\ndescription: Store policy\n---\nAsk for a receipt.',
          },
        ],
      }),
    );
  const resolve = async (overrides: object) =>
    z
      .object({
        contentHash: z.string(),
        harnessSettings: z.object({ skillVersionIds: z.string().array() }),
      })
      .parse(
        await make(sample + '/resolve-config', {
          modelConfigVersionId: model.versionId,
          harnessConfigVersionId: harness.versionId,
          overrides,
        }),
      );
  const noSkills = await resolve({ skills: 'off' });
  const disabled = await resolve({ skills: 'off', skillVersionIds: [skill.versionId] });
  expect(disabled.contentHash).toEqual(noSkills.contentHash);
  const active = await resolve({ skills: 'profile_only', skillVersionIds: [skill.versionId] });
  expect(active.harnessSettings.skillVersionIds).toEqual([skill.versionId]);
  expect(active.contentHash).not.toEqual(noSkills.contentHash);
});
