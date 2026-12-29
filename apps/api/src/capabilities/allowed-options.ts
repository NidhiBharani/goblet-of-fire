import type { Setting } from './capabilities.schema.js';

interface Entry {
  settings: Record<string, Setting>;
}
interface Match {
  responses?: boolean;
  adapter?: Entry;
  model?: Entry;
  pair?: Entry | null;
}
export interface Option {
  allowed: boolean;
  reason: string | null;
  type: NonNullable<Setting['type']> | null;
  values: string[] | null;
  min: number | null;
  max: number | null;
  default: string | number | boolean | null;
  onlyWhen: NonNullable<Setting['only_when']> | null;
  appliedBy: 'gateway' | 'adapter' | null;
  maxCharacters: number | null;
}
export type Options = Record<string, Option>;

/** Start a new config at 64 Ki tokens, respecting a smaller declared capacity.
 * Clearing the field still delegates to the provider. */
export function defaultOutputTokens(options: Options) {
  const setting = options.maxOutputTokens;
  if (!setting?.allowed || setting.onlyWhen) return null;
  return Math.min(setting.max ?? Infinity, Math.max(65_536, setting.min ?? 1));
}

function camel(name: string) {
  return name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

/** What a harness does when nothing is asked of it, so a build without the setting takes it too. */
const unasked: Record<string, string> = { memoryMode: 'off', skills: 'own_and_profile' };

/** Only the model knows its context and tool API. Only the adapter knows its harness settings. */
export function allowedOptions({ adapter, model, pair, responses }: Match): Options {
  const names = new Set([
    ...Object.keys(adapter?.settings ?? {}),
    ...Object.keys(model?.settings ?? {}),
    'token_budget',
  ]);
  const options: Options = {};
  for (const name of names) {
    const override = pair?.settings[name];
    const a = adapter?.settings[name];
    const m = model?.settings[name];
    const shared = ['temperature', 'thinking_effort', 'max_output_tokens'].includes(name);
    const entries = override ? [override] : [a, m].filter((s): s is Setting => !!s);
    const unsupported = entries.find((s) => s.support === 'unknown' || s.support === 'no');
    const setting = override ?? m ?? a;
    let reason = unsupported?.reason ?? (unsupported ? 'Not supported.' : null);
    if (
      unsupported?.support === 'unknown' ||
      (!override && shared && ((adapter && !a) || (model && !m)))
    )
      reason =
        'Support is unknown. Ask an admin to complete the ' +
        (override ? 'pair' : unsupported === a ? 'adapter' : 'model') +
        ' entry.';
    if (name === 'tool_calls' && setting?.api === 'responses' && !responses)
      reason = 'This model requires the Responses API for tool calls.';
    const minimums = entries.flatMap((s) => s.fixed ?? s.min ?? []);
    const maximums = entries.flatMap((s) => s.fixed ?? s.max ?? []);
    const min = minimums.length ? Math.max(...minimums) : null;
    const max = maximums.length ? Math.min(...maximums) : null;
    if (min !== null && max !== null && max < min) reason = 'These limits do not overlap.';
    const lists = entries.flatMap((s) => (s.values ? [s.values] : []));
    const values = lists[0]?.filter((value) => lists.every((list) => list.includes(value))) ?? null;
    if (values?.length === 0 && !reason) reason = 'There are no common values.';
    const condition = setting?.only_when;
    const onlyWhen = condition
      ? Object.fromEntries(Object.entries(condition).map(([key, choices]) => [camel(key), choices]))
      : null;
    const standard = setting?.default ?? setting?.fixed ?? null;
    const numeric = typeof standard === 'number';
    const validDefault =
      (!values || values.includes(String(standard))) &&
      (!numeric || ((min === null || standard >= min) && (max === null || standard <= max)));
    // Older maps repeated the implementation note in place of a reason.
    const explanation =
      name === 'tools' && values?.length && setting?.reason === setting?.how
        ? 'This build supports only these tools: ' +
          values.map((v) => v.replaceAll('_', ' ')).join(', ') +
          '.'
        : setting?.reason;
    options[camel(name)] = {
      allowed: reason === null,
      reason: reason ?? explanation ?? null,
      type: setting?.type ?? a?.type ?? null,
      values,
      min,
      max,
      default: validDefault ? standard : null,
      onlyWhen,
      appliedBy: override?.applied_by ?? a?.applied_by ?? null,
      maxCharacters: setting?.max_characters ?? null,
    };
  }
  options.tokenBudget = {
    allowed: true,
    type: 'integer',
    min: 1,
    max: null,
    reason: null,
    values: null,
    default: null,
    onlyWhen: null,
    appliedBy: 'gateway',
    maxCharacters: null,
  };
  if (model) options.timeoutSeconds = { ...options.tokenBudget, max: 2_000_000 };
  return options;
}

export interface Refusal {
  setting: string;
  reason: string;
  instead: string;
}

export function refusals(options: Options, settings: Record<string, unknown>): Refusal[] {
  const refused: Refusal[] = [];
  for (const [setting, option] of Object.entries(options)) {
    const value = settings[setting];
    if (value == null || (setting === 'memoryMode' && value === 'off')) continue;
    if (!option.allowed && value === unasked[setting]) continue;
    const { allowed, reason, min, max, values, onlyWhen } = option;
    const refuse = (why: string, instead: string) =>
      refused.push({ setting, reason: why, instead });
    if (!allowed) {
      refuse(
        reason ?? 'Not supported.',
        unasked[setting] ? `Use ${unasked[setting]}.` : 'Leave this setting unset.',
      );
      continue;
    }
    for (const [name, choices] of Object.entries(onlyWhen ?? {})) {
      const actual = settings[name] ?? options[name]?.default;
      if (!choices.some((choice) => choice === actual))
        refuse(
          reason ?? 'The condition is not met.',
          'Set ' + name + ' to ' + choices.join(' or ') + '.',
        );
    }
    if (
      values &&
      [value].flat().some((item) => typeof item !== 'string' || !values.includes(item))
    ) {
      refuse('Unsupported value.', 'Choose ' + values.join(' or ') + '.');
    }
    if (typeof value === 'number') {
      if (min !== null && value < min)
        refuse('Below the minimum.', 'Use at least ' + min.toLocaleString('en') + '.');
      if (max !== null && value > max)
        refuse('Above the maximum.', 'Use at most ' + max.toLocaleString('en') + '.');
    }
  }
  return refused;
}
