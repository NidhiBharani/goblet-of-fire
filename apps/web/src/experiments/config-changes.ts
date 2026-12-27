import { differencesBetween } from '@goblet/api/config-difference';
import type { ConfigChange, ConfigVersionAnswer, HarnessBuildSummary } from '@goblet/api/config';
import type { ModelAnswer } from '@goblet/api/models';

/** What a config can be made of, beside the versions there are. */
export interface ConfigParts {
  configVersions: ConfigVersionAnswer[];
  harnessBuilds: HarnessBuildSummary[];
  modelEntries: Pick<ModelAnswer, 'id' | 'name' | 'state'>[];
}

/** Every config version, with what the unsaved changes put in place of its content. */
export function withChanges(
  { configVersions, harnessBuilds, modelEntries }: ConfigParts,
  changes: ConfigChange[],
): ConfigVersionAnswer[] {
  const byVersion = new Map(changes.map((change) => [change.configVersionId, change]));
  return configVersions.map((version) => {
    const change = byVersion.get(version.versionId);
    if (!change) return version;
    const { harnessBuildId, modelEntryId, settings } = change;
    return {
      ...version,
      harnessBuildId,
      harness: harnessBuilds.find(({ id }) => id === harnessBuildId) ?? version.harness,
      modelEntryId,
      model: modelEntries.find(({ id }) => id === modelEntryId)?.name ?? version.model,
      settings,
    };
  });
}

/** Whether a change would make a new version. */
export function changesAnything(parts: ConfigParts, change: ConfigChange): boolean {
  const isIt = ({ versionId }: ConfigVersionAnswer) => versionId === change.configVersionId;
  const from = parts.configVersions.find(isIt);
  const to = withChanges(parts, [change]).find(isIt);
  return from !== undefined && to !== undefined && differencesBetween(from, to).length > 0;
}
