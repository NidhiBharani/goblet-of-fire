import {
  type ConfigVersionAnswer,
  effectiveHarnessSettings,
  modelConfigVersionSchema,
  harnessConfigVersionSchema,
  type ModelConfigVersion,
  type HarnessConfigVersion,
} from '@goblet/api/config';
import {
  matrixAnswerSchema,
  type Matrix,
  type MatrixCell,
  type MatrixDimension,
  type MatrixRequest,
} from '@goblet/api/matrix';
import { seedMemoryListSchema, skillListSchema } from '@goblet/api/profile';
import { skillModes, memoryModes } from '../configs/library';
import { computed } from 'vue';
import { callApi } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import { holds, useSession } from '../access/session';
import { configVersionName, inWords } from '../ui/words';

export const dimensionNames: Record<MatrixDimension, string> = {
  modelConfigVersionId: 'Model config',
  harnessConfigVersionId: 'Harness config',
  stepBudget: 'Step budget',
  tokenBudget: 'Token budget',
  temperature: 'Temperature',
  maxOutputTokens: 'Max output tokens',
  timeoutSeconds: 'Proxy timeout (seconds)',
  thinkingEffort: 'Thinking effort',
  memoryMode: 'Memory mode',
  skills: 'Skill mode',
  skillVersionIds: 'Skill combination',
  seedMemoryVersionId: 'Seed memory',
  instructions: 'Instructions',
  tools: 'Tools',
};
export { skillModes };
type Settings = NonNullable<MatrixRequest['settings']>;
export type Alternatives = { [D in keyof Settings]-?: NonNullable<Settings[D]> };

export type Library = {
  models: ModelConfigVersion[];
  harnesses: HarnessConfigVersion[];
};

export function useMatrixLibrary(projectId: string) {
  const session = useSession();
  const source = (name: string) =>
    holds(session.value, 'config.view', projectId)
      ? '/projects/' + projectId + '/' + name
      : undefined;
  const models = useAnswer(() => source('model-config-versions'), modelConfigVersionSchema.array());
  const harnesses = useAnswer(
    () => source('harness-config-versions'),
    harnessConfigVersionSchema.array(),
  );
  const library = computed(() =>
    models.data.value && harnesses.data.value
      ? { models: models.data.value, harnesses: harnesses.data.value }
      : undefined,
  );
  return { library, models, harnesses };
}

export function useMatrixResources(projectId: string, enabled: () => boolean = () => true) {
  const session = useSession();
  const source = (name: string) =>
    enabled() && holds(session.value, 'config.view', projectId)
      ? '/projects/' + projectId + '/' + name
      : undefined;
  const skills = useAnswer(() => source('skill-versions'), skillListSchema);
  const seeds = useAnswer(() => source('seed-memory-versions'), seedMemoryListSchema);
  return { skills, seeds };
}

type Pin = { name: string; number: number; versionId: string };
function indexByVersion(pins: Pin[] | undefined) {
  return new Map(pins?.map((pin) => [pin.versionId, configVersionName(pin)]));
}

export function useMatrixLabels(projectId: string, matrix: () => Matrix | undefined) {
  const { models, harnesses } = useMatrixLibrary(projectId);
  const { skills, seeds } = useMatrixResources(
    projectId,
    () =>
      !!matrix()?.dimensions.some((d) => d === 'skillVersionIds' || d === 'seedMemoryVersionId'),
  );
  return computed(() => {
    const model = indexByVersion(models.data.value);
    const harness = indexByVersion(harnesses.data.value);
    const skill = indexByVersion(skills.data.value);
    const seed = indexByVersion(seeds.data.value);
    const pin = (names: Map<string, string>, id: string) =>
      names.get(id) ?? 'Version ' + id.slice(0, 8);
    function value({ selection }: MatrixCell, dimension: MatrixDimension): string {
      const settings = selection.overrides;
      switch (dimension) {
        case 'modelConfigVersionId':
          return pin(model, selection.modelConfigVersionId);
        case 'harnessConfigVersionId':
          return pin(harness, selection.harnessConfigVersionId);
        case 'skillVersionIds':
          return settings.skillVersionIds?.map((id) => pin(skill, id)).join(' + ') || 'None';
        case 'skills':
          return settings.skills ? skillModes[settings.skills] : 'Off';
        case 'seedMemoryVersionId':
          return settings.seedMemoryVersionId ? pin(seed, settings.seedMemoryVersionId) : 'None';
        case 'instructions':
          return settings.instructions || 'None';
        case 'tools':
          return settings.tools === null
            ? 'Harness defaults'
            : settings.tools?.map(inWords).join(' + ') || 'None';
        case 'timeoutSeconds':
          return String(settings.timeoutSeconds ?? 'Proxy default');
        case 'thinkingEffort':
          return settings.thinkingEffort === 'xhigh'
            ? 'Extra high'
            : inWords(settings.thinkingEffort ?? 'Model default');
        case 'memoryMode':
          return memoryModes[settings.memoryMode ?? 'off'];
        default:
          return String(settings[dimension] ?? 'Model default');
      }
    }
    function describe(
      cell: MatrixCell,
      dimensions: MatrixDimension[] = matrix()?.dimensions ?? [],
    ) {
      return dimensions.map((d) => dimensionNames[d] + ' ' + value(cell, d)).join(' · ');
    }
    return { value, describe };
  });
}

export function matrixRequest(matrix: Matrix): MatrixRequest {
  return {
    ...matrix.request,
    selected: matrix.cells.filter((c) => c.selected).map((c) => c.key),
    ...(matrix.baseline && { baseline: matrix.baseline }),
  };
}

export function submitMatrix(
  projectId: string,
  experimentId: string,
  body: MatrixRequest,
  apply = false,
) {
  const path = '/projects/' + projectId + '/experiments/' + experimentId + '/matrix';
  return callApi('POST', apply ? path : path + '/preview', {
    body,
    answer: matrixAnswerSchema,
    limitMs: 65000,
  });
}

/** Prefer the source when it still matches. A private run may have been saved under new names. */
export function savedPairOf(config: ConfigVersionAnswer, library: Library) {
  if (!config.modelEntryVersionId || !config.harnessSettings) return;
  const model = library.models.filter(
    (v) =>
      v.modelEntryVersionId === config.modelEntryVersionId &&
      v.settings.temperature === config.settings.temperature &&
      v.settings.thinkingEffort === config.settings.thinkingEffort &&
      (v.settings.timeoutSeconds ?? null) === (config.settings.timeoutSeconds ?? null) &&
      v.settings.maxOutputTokens === config.settings.maxOutputTokens,
  );
  const harness = library.harnesses.filter((v) => {
    if (v.harnessBuildId !== config.harnessBuildId) return false;
    const settings = effectiveHarnessSettings(v.settings, v.normalization);
    return JSON.stringify(settings) === JSON.stringify(config.harnessSettings);
  });
  const m = model.find((v) => v.versionId === config.modelConfigVersionId) ?? model[0];
  const h = harness.find((v) => v.versionId === config.harnessConfigVersionId) ?? harness[0];
  if (m && h) return { modelConfigVersionId: m.versionId, harnessConfigVersionId: h.versionId };
}
