import { z } from 'zod';
import {
  configPartNames,
  differencesBetween,
  type ConfigPart,
} from '../configs/config-difference.js';
import type {
  ConfigVersionAnswer,
  HarnessBuildSummary,
  ModelEntrySummary,
} from '../configs/config.schema.js';
import type { Measure } from '../tasks/task.schema.js';
import {
  canCombine,
  comparedAs,
  MAIN_TASKS_FOR_A_VERDICT,
  planSchema,
  presetSchema,
  type Plan,
  type Preset,
} from './plan.js';
import type { PlannableTask } from './settings.js';

const { baselineId, compared, presets, agentIds, tasks } = planSchema.shape;

/** What pressing a preset does: it is added to those of the plan, or taken out if it is one. */
export const presetOfferSchema = z.object({
  preset: presetSchema,
  name: z.string(),
  /** The one thing it varies. */
  variable: z.string(),
  /** It is one of the plan's, so pressing it takes it out. */
  chosen: z.boolean(),
  /** How many main tasks it picks when it is the only preset. */
  mainTaskCount: z.number(),
  /** The whole combination, including a preview when something is missing. */
  mainTaskCountAfter: z.number(),
  otherTaskCountAfter: z.number(),
  /** Whether that is enough main tasks for a verdict. */
  verdictPossible: z.boolean(),
  /** What a reader of its result has to know. */
  statement: z.string().nullable(),
  /** The presets of the plan afterwards. */
  presets: presets.unwrap(),
  agentIds,
  tasks,
  /** Null when something is missing. The plan then stays as it is. */
  configs: z.object({ baselineId, compared }).nullable(),
  /** What to set up first. */
  missing: z.array(z.string()),
});
export type PresetOffer = z.infer<typeof presetOfferSchema>;

/** What a preset can pick from: all that the project has. */
export interface PresetParts {
  configVersions: ConfigVersionAnswer[];
  /** Those of one harness together, the oldest first. */
  harnessBuilds: HarnessBuildSummary[];
  modelEntries: ModelEntrySummary[];
  tasks: PlannableTask[];
}

interface Definition {
  name: string;
  /** The one thing it varies. */
  variable: string;
  /** Its main tasks are those that measure this. Without it, every task is a main task. */
  measures?: Measure;
  statement?: string;
  pair: {
    /** The one part in which its two configs differ. */
    part: ConfigPart;
    /** Whether there are two of that part to compare, and what to do when there are not. */
    hasTwo?: (parts: PresetParts) => boolean;
    getSecond?: string;
  };
}

const definitions: Record<Preset, Definition> = {
  'model comparison': {
    name: 'Model comparison',
    variable: 'Model',
    pair: {
      part: 'model',
      hasTwo: ({ modelEntries }) => modelEntries.length > 1,
      getSecond: 'Add a second model entry',
    },
  },
  'harness comparison': {
    name: 'Harness comparison',
    variable: 'Harness',
    statement:
      'Memory is part of what differs between two harnesses, so a change is not the effect of the harness alone.',
    pair: {
      part: 'harness',
      hasTwo: ({ harnessBuilds }) => countHarnesses(harnessBuilds) > 1,
      getSecond: 'Install a second harness',
    },
  },
  'harness upgrade': {
    name: 'Harness upgrade',
    variable: 'Harness version',
    pair: {
      part: 'harnessVersion',
      hasTwo: ({ harnessBuilds }) => countHarnesses(harnessBuilds) < harnessBuilds.length,
      getSecond: 'Install a second build of the same harness',
    },
  },
  'skill impact': {
    name: 'Skill impact',
    variable: 'Skill',
    measures: 'skill',
    pair: {
      part: 'skills',
    },
  },
  'memory impact': {
    name: 'Memory impact',
    variable: 'Memory',
    measures: 'memory',
    pair: {
      part: 'memoryMode',
    },
  },
};

function countHarnesses(builds: HarnessBuildSummary[]): number {
  return new Set(builds.map(({ name }) => name)).size;
}

/** What an experiment with these presets varies, in words. */
export function variableOf(presets: Preset[]): string | null {
  if (presets.length === 0) return null;
  return presets
    .map((preset, index) => {
      const { variable } = definitions[preset];
      return index === 0 ? variable : variable.toLowerCase();
    })
    .join(', ');
}

/** What pressing each preset would do to a plan. */
export function offerPresets(plan: Plan, parts: PresetParts): PresetOffer[] {
  return presetSchema.options.map((preset) => {
    const chosen = plan.presets.includes(preset);
    const presets = press(plan.presets, preset);
    const alone = pickTasks(plan, [preset], parts);
    const mainTaskCount = alone.tasks.filter(({ main }) => main).length;
    // Taking out the last preset leaves the plan as it is.
    const { agentIds, tasks } = presets.length === 0 ? plan : pickTasks(plan, presets, parts);
    const mainTaskCountAfter = tasks.filter(({ main }) => main).length;
    const { name, variable, statement = null } = definitions[preset];
    const offer = {
      preset,
      name,
      variable,
      chosen,
      mainTaskCount,
      agentIds,
      tasks,
      mainTaskCountAfter,
      otherTaskCountAfter: tasks.length - mainTaskCountAfter,
      verdictPossible: mainTaskCount >= MAIN_TASKS_FOR_A_VERDICT,
      statement,
      presets,
    };
    const { baselineId, compared } = plan;
    const asPlanned = { baselineId, compared };
    if (presets.length === 0) {
      return { ...offer, configs: asPlanned, missing: [] };
    }
    const configs = pickConfigs(plan, presets, parts);
    // Taking one out is never refused, whatever became of the configs of the rest.
    if (chosen) return { ...offer, configs: configs ?? asPlanned, missing: [] };
    const missing = [
      ...(configs === null ? missingConfigs(presets, parts) : []),
      ...missingTasks(presets, tasks),
    ];
    return { ...offer, configs: missing.length === 0 ? configs : null, missing };
  });
}

/** The plan after a preset is pressed. One that misses something changes nothing. */
export function applyPreset(plan: Plan, { presets, agentIds, tasks, configs }: PresetOffer): Plan {
  return configs === null ? plan : { ...plan, presets, agentIds, tasks, ...configs };
}

/** One that cannot be combined with those of the plan takes their place. */
function press(chosen: Preset[], preset: Preset): Preset[] {
  if (chosen.includes(preset)) return chosen.filter((one) => one !== preset);
  const together = presetSchema.options.filter((one) => one === preset || chosen.includes(one));
  return canCombine(together) ? together : [preset];
}

/**
 * Every task of the chosen agents, or of all agents when none is chosen. An experiment has one set
 * of main tasks: those of the preset that measures one thing, or else all of them.
 */
function pickTasks(
  { agentIds: chosen }: Plan,
  presets: Preset[],
  { tasks }: PresetParts,
): Pick<Plan, 'agentIds' | 'tasks'> {
  const agentIds =
    chosen.length > 0
      ? chosen
      : [...new Set(tasks.flatMap(({ agent }) => (agent ? [agent.id] : [])))];
  const measures = presets.flatMap((preset) => definitions[preset].measures ?? []);
  return {
    agentIds,
    tasks: tasks
      .filter(({ agent }) => !agent || agentIds.includes(agent.id))
      .map(({ versionId, tags }) => ({
        taskVersionId: versionId,
        main: measures.length === 0 || measures.includes(tags.measures),
      })),
  };
}

/** One baseline with one config for each preset, or null when no version can be that baseline. */
function pickConfigs(plan: Plan, presets: Preset[], parts: PresetParts): PresetOffer['configs'] {
  const planned = [plan.baselineId, ...plan.compared.map((one) => one.configVersionId)];
  const versions = inOrderOfChoice(
    planned,
    parts.configVersions.filter((v) => !unavailableConfig(v, parts)),
  );
  for (const baseline of versions) {
    const others = presets.map((preset) => findOther(preset, baseline, versions, parts));
    const found = others.filter((other) => other !== undefined);
    if (found.length < presets.length) continue;
    return {
      baselineId: baseline.versionId,
      compared: found.map(
        (version) =>
          plan.compared.find((one) => one.configVersionId === version.versionId) ??
          comparedAs(version),
      ),
    };
  }
  return null;
}

/**
 * What the plan names already, then each config's newest version, then the earlier versions. The
 * versions of a config come together, its newest first.
 */
function inOrderOfChoice(
  planned: (string | null)[],
  versions: ConfigVersionAnswer[],
): ConfigVersionAnswer[] {
  const named = versions
    .filter(({ versionId }) => planned.includes(versionId))
    .toSorted((one, other) => planned.indexOf(one.versionId) - planned.indexOf(other.versionId));
  const isNewest = ({ name, number }: ConfigVersionAnswer, index: number) => {
    const before = versions[index - 1];
    return before?.name !== name || before.number !== number + 1;
  };
  const newest = versions.filter(isNewest);
  return [...new Set([...named, ...newest, ...versions])];
}

/** The first version that differs from the baseline only in what the preset varies. */
function findOther(
  preset: Preset,
  baseline: ConfigVersionAnswer,
  versions: ConfigVersionAnswer[],
  { harnessBuilds }: PresetParts,
): ConfigVersionAnswer | undefined {
  const { pair } = definitions[preset];
  const ageOf = ({ harnessBuildId }: ConfigVersionAnswer) =>
    harnessBuilds.findIndex(({ id }) => id === harnessBuildId);
  return versions.find(
    (version) =>
      isOnly(pair.part, differencesBetween(baseline, version)) &&
      // An upgrade goes from an older build to a newer one.
      (pair.part !== 'harnessVersion' || ageOf(version) > ageOf(baseline)),
  );
}

function isOnly(part: ConfigPart, differences: ConfigPart[]): boolean {
  if (part === 'harness' && differences.includes('harness'))
    return differences.every((d) => d === 'harness' || d === 'memoryMode');
  return differences.length === 1 && differences[0] === part;
}

/** What to set up before these presets can have their configs. */
function missingConfigs(presets: Preset[], parts: PresetParts): string[] {
  const { configVersions } = parts;
  const missing = presets.flatMap((preset) => {
    const { pair } = definitions[preset];
    if (configVersions.some((one) => findOther(preset, one, configVersions, parts))) return [];
    const partName = configPartNames[pair.part].toLowerCase();
    const make = `ake a config that differs from another only in the ${partName}.`;
    return !pair.hasTwo || !pair.getSecond || pair.hasTwo(parts)
      ? `M${make}`
      : `${pair.getSecond}, then m${make}`;
  });
  if (missing.length > 0) return missing;
  // Each has its two configs, but not around the same one.
  const only = presets.map((preset) => `only in the ${definitions[preset].variable.toLowerCase()}`);
  return [
    `No config can be the baseline of all these presets. Make configs that each differ from the same one ${only.join(' or ')}.`,
  ];
}

function missingTasks(presets: Preset[], tasks: Plan['tasks']): string[] {
  if (tasks.some(({ main }) => main)) return [];
  const measured = presets.flatMap((preset) => definitions[preset].measures ?? []);
  if (measured.length === 0) return ['Choose an agent that has a task.'];
  return measured.map((measure) => `Tag a task of the chosen agents as a ${measure} task.`);
}

/** The presets of a plan that none of its comparisons is about, as when its configs were changed. */
export function presetsNotHeld(presets: Preset[], comparisons: ConfigPart[][]): string[] {
  return presets
    .filter((preset) => {
      const { pair } = definitions[preset];
      return !comparisons.some((differences) => isOnly(pair.part, differences));
    })
    .map((preset) => {
      const { name, variable } = definitions[preset];
      return `${name} is chosen, but no compared config differs from the baseline only in the ${variable.toLowerCase()}`;
    });
}

export function unavailableConfig(
  version: ConfigVersionAnswer,
  parts: Pick<PresetParts, 'harnessBuilds' | 'modelEntries'>,
) {
  if (version.archivedAt) return 'This config is archived.';
  if (!parts.harnessBuilds.some((b) => b.id === version.harnessBuildId))
    return (
      version.harness.name +
      ' ' +
      version.harness.version +
      ' is unavailable. Choose an installed build that passed its test kit.'
    );
  const model = parts.modelEntries.find((m) => m.id === version.modelEntryId);
  if (!model || (model.state && model.state !== 'approved'))
    return version.model + ' is ' + (model?.state ?? 'unavailable') + '. Choose an approved model.';
  return null;
}
