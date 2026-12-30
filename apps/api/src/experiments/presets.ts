import { z } from 'zod';
import type { ConfigPart } from '../configs/config-difference.js';
import type {
  ConfigVersionAnswer,
  HarnessBuildSummary,
  ModelEntrySummary,
} from '../configs/config.schema.js';
import type { Measure } from '../tasks/task.schema.js';
import {
  canCombine,
  MAIN_TASKS_FOR_A_VERDICT,
  planSchema,
  presetSchema,
  type Plan,
  type Preset,
} from './plan.js';
import type { PlannableTask } from './settings.js';

const { presets, tasks } = planSchema.shape;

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
  tasks,
  /** What to set up first. */
  missing: z.array(z.string()),
});
export type PresetOffer = z.infer<typeof presetOfferSchema>;

interface Definition {
  name: string;
  /** The one thing it varies. */
  variable: string;
  /** Its main tasks are those that measure this. Without it, every task is a main task. */
  measures?: Measure;
  statement?: string;
  /** The one part in which its two configs differ. */
  part: ConfigPart;
}

const definitions: Record<Preset, Definition> = {
  'model comparison': {
    name: 'Model comparison',
    variable: 'Model',
    part: 'model',
  },
  'harness comparison': {
    name: 'Harness comparison',
    variable: 'Harness',
    statement:
      'Memory is part of what differs between two harnesses, so a change is not the effect of the harness alone.',
    part: 'harness',
  },
  'harness upgrade': {
    name: 'Harness upgrade',
    variable: 'Harness version',
    part: 'harnessVersion',
  },
  'skill impact': {
    name: 'Skill impact',
    variable: 'Skill',
    measures: 'skill',
    part: 'skills',
  },
  'memory impact': {
    name: 'Memory impact',
    variable: 'Memory',
    measures: 'memory',
    part: 'memoryMode',
  },
};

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
export function offerPresets(plan: Plan, available: PlannableTask[]): PresetOffer[] {
  return presetSchema.options.map((preset) => {
    const chosen = plan.presets.includes(preset);
    const presets = press(plan.presets, preset);
    const mainTaskCount = pickTasks([preset], available).filter(({ main }) => main).length;
    // Taking out the last preset leaves the plan as it is.
    const tasks = presets.length === 0 ? plan.tasks : pickTasks(presets, available);
    const mainTaskCountAfter = tasks.filter(({ main }) => main).length;
    const { name, variable, statement = null } = definitions[preset];
    return {
      preset,
      name,
      variable,
      chosen,
      mainTaskCount,
      tasks,
      mainTaskCountAfter,
      otherTaskCountAfter: tasks.length - mainTaskCountAfter,
      verdictPossible: mainTaskCount >= MAIN_TASKS_FOR_A_VERDICT,
      statement,
      presets,
      // Taking one out is never refused.
      missing: chosen ? [] : missingTasks(presets, tasks),
    };
  });
}

/** One that cannot be combined with those of the plan takes their place. */
function press(chosen: Preset[], preset: Preset): Preset[] {
  if (chosen.includes(preset)) return chosen.filter((one) => one !== preset);
  const together = presetSchema.options.filter((one) => one === preset || chosen.includes(one));
  return canCombine(together) ? together : [preset];
}

function pickTasks(presets: Preset[], available: PlannableTask[]): Plan['tasks'] {
  const measures = presets.flatMap((preset) => definitions[preset].measures ?? []);
  return available.map(({ versionId, tags }) => ({
    taskVersionId: versionId,
    main: measures.length === 0 || measures.includes(tags.measures),
  }));
}

function isOnly(part: ConfigPart, differences: ConfigPart[]): boolean {
  if (part === 'harness' && differences.includes('harness'))
    return differences.every((d) => d === 'harness' || d === 'memoryMode');
  return differences.length === 1 && differences[0] === part;
}

function missingTasks(presets: Preset[], tasks: Plan['tasks']): string[] {
  if (tasks.some(({ main }) => main)) return [];
  const measured = presets.flatMap((preset) => definitions[preset].measures ?? []);
  if (measured.length === 0) return ['Choose a published task set version with tasks.'];
  return measured.map((measure) => `Tag a task in this set as a ${measure} task.`);
}

/** The presets of a plan that none of its comparisons is about, as when its configs were changed. */
export function presetsNotHeld(presets: Preset[], comparisons: ConfigPart[][]): string[] {
  return presets
    .filter((preset) => {
      const { part } = definitions[preset];
      return !comparisons.some((differences) => isOnly(part, differences));
    })
    .map((preset) => {
      const { name, variable } = definitions[preset];
      return `${name} is chosen, but no compared config differs from the baseline only in the ${variable.toLowerCase()}`;
    });
}

export function unavailableConfig(
  version: ConfigVersionAnswer,
  parts: { harnessBuilds: HarnessBuildSummary[]; modelEntries: ModelEntrySummary[] },
) {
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
