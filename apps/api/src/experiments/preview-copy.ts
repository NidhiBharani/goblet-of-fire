import type { ConfigVersionAnswer } from '../configs/config.schema.js';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import type { TaskVersionSummary } from '../tasks/task.schema.js';
import type { CopyPreview } from './experiment.schema.js';
import { findMisfits } from './find-misfits.js';
import type { Plan } from './plan.js';
import { variableOf, unavailableConfig, type PresetParts } from './presets.js';
import { reviewSettings, tasksToPlan, type SettingName, type SettingsBasis } from './settings.js';

/** What the preview shows as components of their own, whether or not they have their defaults. */
const shownApart: SettingName[] = ['tasksUsed', 'trialsPerMainTask', 'trialsPerOtherTask'];

interface Parts extends Pick<PresetParts, 'harnessBuilds' | 'modelEntries'> {
  configVersions: ConfigVersionAnswer[];
  agents: { id: string; name: string }[];
  /** Every version of the project's tasks, each task's newest first. */
  taskVersions: TaskVersionSummary[];
  executionDefaults: SettingsBasis['executionDefaults'];
  projectDefaults?: SettingsBasis['projectDefaults'];
  limits: LimitsInForce;
}

/** What a copy of a plan would hold, and what has changed around the plan since it was made. */
export function previewCopy(plan: Plan, parts: Parts): Omit<CopyPreview, 'name'> {
  const { configVersions, agents, taskVersions, executionDefaults, limits } = parts;
  const misfits = findMisfits({ configVersions, tasks: taskVersions }, limits);
  const misfitsOf = (id: string) =>
    misfits.filter(({ versionId }) => versionId === id).map(({ text }) => text);
  const planned = [
    ...(plan.baselineId === null ? [] : [{ configVersionId: plan.baselineId, label: null }]),
    ...plan.compared,
  ];
  return {
    plan,
    variable: variableOf(plan.presets),
    configs: planned.flatMap(({ configVersionId, label }) => {
      const version = configVersions.find(({ versionId }) => versionId === configVersionId);
      if (!version) return [];
      const { configId, versionId, name, number, harness, model } = version;
      const unavailable = unavailableConfig(version, parts);
      return [
        {
          configId,
          versionId,
          name,
          number,
          harness,
          model,
          label,
          misfits: [...misfitsOf(versionId), ...(unavailable ? [unavailable] : [])],
        },
      ];
    }),
    agents: agents.filter(({ id }) => plan.agentIds.includes(id)).map(({ name }) => name),
    tasks: plan.tasks.flatMap(({ taskVersionId, main }) => {
      const version = taskVersions.find(({ versionId }) => versionId === taskVersionId);
      if (!version) return [];
      const { versionId, taskId, name, number } = version;
      const newest = taskVersions.find((one) => one.taskId === taskId);
      return [
        {
          versionId,
          name,
          number,
          main,
          misfits: misfitsOf(versionId),
          newest:
            newest === undefined || newest === version
              ? null
              : {
                  versionId: newest.versionId,
                  number: newest.number,
                  misfits: misfitsOf(newest.versionId),
                },
        },
      ];
    }),
    trialsPerTask: plan.trialsPerTask,
    settings: reviewSettings(plan, {
      projectDefaults: parts.projectDefaults ?? null,
      modelEntries: parts.modelEntries,
      tasks: tasksToPlan(plan, taskVersions),
      executionDefaults,
    })
      .overrides.filter(({ setting }) => !shownApart.includes(setting))
      .map(({ name, value }) => ({ name, value })),
  };
}
