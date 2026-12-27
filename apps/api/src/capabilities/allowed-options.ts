import type { Setting } from './capabilities.schema.js';

interface Entry {
  settings: Record<string, Setting>;
}
interface Match {
  adapter: Entry;
  model: Entry;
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

function camel(name: string) {
  return name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

/** Only the model knows its context and tool API. Only the adapter knows its harness settings. */
export function allowedOptions({ adapter, model, pair }: Match): Options {
  const names = new Set([
    ...Object.keys(adapter.settings),
    ...Object.keys(model.settings),
    'token_budget',
  ]);
  const options: Options = {};
  for (const name of names) {
    const override = pair?.settings[name];
    const a = adapter.settings[name];
    const m = model.settings[name];
    const shared = ['temperature', 'thinking_effort', 'max_output_tokens'].includes(name);
    const entries = override ? [override] : [a, m].filter((s): s is Setting => !!s);
    const unsupported = entries.find((s) => s.support === 'unknown' || s.support === 'no');
    const setting = override ?? m ?? a;
    let reason =
      unsupported?.reason ?? (unsupported ? 'Support is ' + unsupported.support + '.' : null);
    if (!override && shared && (!a || !m)) reason = 'Support is unknown.';
    if (name === 'tool_calls' && setting?.api === 'responses')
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
    options[camel(name)] = {
      allowed: reason === null,
      reason: reason ?? setting?.reason ?? null,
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
  return options;
}
