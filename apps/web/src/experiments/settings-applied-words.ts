import type { CheckedSetting, MemoryFound, Validity } from '@goblet/api/validity';
import { memoryModes } from '../configs/library';
import { counted, effortName } from '../ui/words';

type CheckedConfig = NonNullable<Validity['settings']>['configs'][number];
type Evidence = CheckedConfig['settings'][number];
type Value = Evidence['requested'];

interface SettingRow {
  name: string;
  requested: string;
  /** Each value the evidence shows, with how many trials when that is of use. */
  found: string[];
  tone: 'good' | 'warn' | 'neutral';
  reading: string;
}

export const checkedNames: Record<CheckedSetting, string> = {
  memory: 'Memory',
  thinking_effort: 'Thinking effort',
  temperature: 'Temperature',
  max_output_tokens: 'Max output tokens',
  step_budget: 'Step budget',
  model: 'Model served',
};

/** What a trace says of memory: whether any was loaded, never which mode the config has. */
const memoryFound: Record<MemoryFound, string> = {
  none: 'None loaded',
  empty: 'Loaded, empty at start',
  text: 'Loaded with text',
};

/** No mode of a config is spelled as something a trace shows. */
const memoryWords: Record<string, string> = { ...memoryModes, ...memoryFound };

export function settingRows(config: CheckedConfig): SettingRow[] {
  return config.settings.map((evidence) => {
    const { applied, setting } = evidence;
    const inSome = applied.length > 1 || applied.some(({ matches }) => matches === false);
    return {
      name: checkedNames[setting],
      requested: requestedWords(evidence, config),
      found: applied.length
        ? applied.map(
            ({ value, trials }) =>
              foundWords(setting, value) + (inSome ? ` (${counted(trials, 'trial')})` : ''),
          )
        : [nothingFound(setting, config)],
      ...readingOf(evidence, config),
    };
  });
}

/** How many scored trials match, of every config. */
export function matchWords(settings: NonNullable<Validity['settings']>): string {
  const { scored, matching, modelUnchecked, withoutEvidence, configs } = settings;
  if (!scored) return 'No trial has a score.';
  const match = `${matching.toLocaleString('en')} of ${counted(scored, 'scored trial')} match across ${counted(configs.length, 'config')}`;
  return [
    match,
    modelUnchecked &&
      `In ${counted(modelUnchecked, 'of these', 'of these')} the model served could not be compared, because the real model was unknown when the plan was locked`,
    withoutEvidence &&
      `${counted(withoutEvidence, 'scored trial')} made no model call, so nothing shows the settings`,
  ]
    .filter(Boolean)
    .map((sentence) => `${String(sentence)}.`)
    .join(' ');
}

function requestedWords({ setting, requested }: Evidence, config: CheckedConfig): string {
  if (requested === null) return 'Model default';
  if (setting === 'memory') return memoryWords[requested] ?? numbered(requested);
  if (setting === 'thinking_effort') return effortName(String(requested));
  if (setting === 'step_budget' && config.fewerStepsInTasks)
    return `${numbered(requested)}, or the lower limit of the task`;
  return numbered(requested);
}

function foundWords(setting: CheckedSetting, value: Value): string {
  if (value === null) return 'Not sent';
  if (setting === 'memory') return memoryWords[value] ?? numbered(value);
  if (setting === 'thinking_effort') return effortName(String(value));
  return setting === 'step_budget' ? `Stopped at ${numbered(value)}` : numbered(value);
}

function nothingFound(setting: CheckedSetting, { mostSteps }: CheckedConfig): string {
  if (mostSteps === null) return 'No evidence';
  if (setting === 'step_budget') return `Not reached, ${numbered(mostSteps)} at most`;
  return setting === 'model' ? 'Not reported' : 'No evidence';
}

function readingOf(
  { setting, applied }: Evidence,
  { mostSteps, differing }: CheckedConfig,
): Pick<SettingRow, 'tone' | 'reading'> {
  const differ = differing.filter(({ settings }) => settings.includes(setting)).length;
  if (differ) return { tone: 'warn', reading: `Differs in ${counted(differ, 'trial')}` };
  if (!applied.length)
    return setting === 'step_budget' && mostSteps !== null
      ? { tone: 'good', reading: 'Within budget' }
      : { tone: 'neutral', reading: 'Unknown' };
  return applied.some(({ matches }) => matches === null)
    ? { tone: 'neutral', reading: 'Not comparable' }
    : { tone: 'good', reading: 'Match' };
}

const numbered = (value: string | number) =>
  typeof value === 'number' ? value.toLocaleString('en') : value;
