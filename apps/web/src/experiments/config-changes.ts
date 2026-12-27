import { differencesBetween } from '@goblet/api/config-difference';
import type {
  ConfigChange,
  ConfigSettings,
  ConfigVersionAnswer,
  HarnessBuildSummary,
} from '@goblet/api/config';
import type { ModelAnswer } from '@goblet/api/models';
import { asSaved } from '../configs/coverage';

/** What a config can be made of, beside the versions there are. */
export interface ConfigParts {
  configVersions: ConfigVersionAnswer[];
  harnessBuilds: HarnessBuildSummary[];
  modelEntries: Pick<ModelAnswer, 'id' | 'name' | 'state'>[];
  /** What a save locks for each agent's own profile, once it is read. */
  ownProfiles?: ConfigSettings['profiles'] | undefined;
}

/** Every config version, with what saving the changes puts in place of its content. */
export function withChanges(
  { configVersions, harnessBuilds, modelEntries, ownProfiles }: ConfigParts,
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
      settings: asSaved(settings, ownProfiles),
    };
  });
}

/** Whether a change would make a new version. */
export function changesAnything(parts: ConfigParts, change: ConfigChange): boolean {
  const isIt = ({ versionId }: ConfigVersionAnswer) => versionId === change.configVersionId;
  const from = parts.configVersions.find(isIt);
  const differs = (made: ConfigParts) => {
    const to = withChanges(made, [change]).find(isIt);
    return from !== undefined && to !== undefined && differencesBetween(from, to).length > 0;
  };
  // Newer versions of the agents' own profiles are no change that the person made.
  return differs(parts) && differs({ ...parts, ownProfiles: undefined });
}
