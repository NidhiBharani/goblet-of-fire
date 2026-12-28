import {
  configSettingsSchema,
  type HarnessConfigVersion,
  type ModelConfigVersion,
} from '@goblet/api/config';
import { differencesBetween } from '@goblet/api/config-difference';
import type { MatrixRequest } from '@goblet/api/matrix';
import type { Plan, Preset } from '@goblet/api/plan';
import { presetsNotHeld, type PresetOffer } from '@goblet/api/presets';
import type { Library } from './matrix';

/** Earlier choices first, then the newest available versions of other configs. */
function ordered<T extends { versionId: string; configId: string }>(
  all: T[],
  preferred: string | undefined,
) {
  const latest = new Map<string, T>();
  for (const version of all)
    if (!latest.has(version.configId)) latest.set(version.configId, version);
  return Array.from(
    new Set([...all.filter((v) => v.versionId === preferred), ...latest.values(), ...all]),
  );
}

function composition(model: ModelConfigVersion, harness: HarnessConfigVersion) {
  return {
    model: model.model,
    modelEntryVersionId: model.modelEntryVersionId,
    harness: harness.harness,
    harnessSettings: harness.settings,
    settings: configSettingsSchema.strip().parse({ ...model.settings, ...harness.settings }),
  };
}

const missing: Record<Preset, string> = {
  'model comparison': 'Choose two different models with the same generation settings.',
  'harness comparison': 'Choose two different harnesses with matching settings apart from memory.',
  'harness upgrade': 'Choose matching settings on two builds of the same harness.',
  'memory impact': 'Choose harness configs that differ only in memory.',
  'skill impact': 'Choose harness configs that differ only in skills.',
};

/** A single shared baseline and one change per preset. Do not generate the whole library product. */
export function matrixPreset(
  plan: Plan,
  offer: PresetOffer,
  library: Library,
  builds: { id: string }[],
): MatrixRequest | string {
  if (!offer.mainTaskCountAfter)
    return (
      offer.missing.find((m) => m.includes('task')) ??
      'Choose a task set with main tasks for this preset.'
    );
  const baseline = plan.matrix?.cells.find((c) => c.key === plan.matrix?.baseline)?.selection;
  const models = ordered(library.models, baseline?.modelConfigVersionId);
  const harnesses = ordered(library.harnesses, baseline?.harnessConfigVersionId);
  if (!models.length || !harnesses.length)
    return 'Save at least one model config and one harness config.';
  const modelPreset = offer.presets.includes('model comparison');
  const harnessPresets = offer.presets.filter((p) => p !== 'model comparison');
  const buildOrder = (h: HarnessConfigVersion) =>
    builds.findIndex((b) => b.id === h.harnessBuildId);
  let issue = missing[offer.preset];
  for (const model of models) {
    const other = modelPreset
      ? models.find(
          (m) =>
            m.modelEntryId !== model.modelEntryId &&
            JSON.stringify(m.settings) === JSON.stringify(model.settings),
        )
      : undefined;
    if (modelPreset && !other) {
      issue = missing['model comparison'];
      continue;
    }
    for (const harness of harnesses) {
      const first = composition(model, harness);
      const alternatives: HarnessConfigVersion[] = [];
      for (const preset of harnessPresets) {
        const next = harnesses.find((h) => {
          if (preset === 'harness upgrade' && buildOrder(h) <= buildOrder(harness)) return false;
          const differences = differencesBetween(first, composition(model, h));
          return !presetsNotHeld([preset], [differences]).length;
        });
        if (!next) {
          issue = missing[preset];
          break;
        }
        alternatives.push(next);
      }
      if (alternatives.length === harnessPresets.length)
        return {
          modelConfigVersionIds: [model.versionId, ...(other ? [other.versionId] : [])],
          harnessConfigVersionIds: [harness.versionId, ...alternatives.map((h) => h.versionId)],
        };
    }
    // Whether a second harness differs in exactly one setting does not depend on the model.
    return issue;
  }
  return issue;
}
