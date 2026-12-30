import { memoryModes, skillModes } from '../configs/library';
import { kindSchema, partSchema, type Trail } from '@goblet/api/trail';
import { z } from 'zod';
import { settingName } from '../models/setting';
import { effortName, harnessName, harnessText, inWords } from '../ui/words';
const value = z.union([z.string(), z.object({ hidden: z.literal(true) })]).nullable();
export const differences = z.array(
  z.object({ part: partSchema, name: z.string(), before: value, after: value }),
);
type Differences = z.infer<typeof differences>;
/** A change in words: an old value and a new one, or one sentence where the values say nothing. */
export interface SaidChange {
  name: string;
  before?: string | null;
  after?: string | null;
  words?: string;
}

const LONGEST = 180;
const id = z.guid();
const ids = z.array(id).min(1);
/** What the API names after the ids it stores. */
const names: Record<string, string> = {
  'task version ids': 'Tasks',
  'incomplete review ids': 'Reviews not finished',
  'skill version ids': 'Skills',
  'seed memory version id': 'Seed memory',
  'model entry id': 'Model entry',
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A structure is stored as JSON. Anything else is a text as it is. */
function structure(value: string | null): unknown {
  if (value === null || !/^[[{]/.test(value)) return value;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed;
  } catch {
    return value;
  }
}

function sayOne(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return value.toLocaleString('en');
  if (typeof value !== 'string') return JSON.stringify(value);
  if (/^\d{4,}$/.test(value)) return Number(value).toLocaleString('en');
  return value.length > LONGEST ? value.slice(0, LONGEST).trimEnd() + '…' : value;
}

/** A setting is one of a few stored words, such as own_and_profile. A text of a person is left as it is. */
function sayValue(value: unknown): string {
  return typeof value === 'string' && /^[a-z]+(_[a-z]+)*$/.test(value)
    ? inWords(harnessName(value))
    : sayOne(value);
}

/** What an item of a list is known by, such as the name of a check or the path of a file. */
function itemName(item: unknown, index: number): string {
  const name = isRecord(item) ? (item['name'] ?? item['path'] ?? item['text']) : undefined;
  return typeof name === 'string' ? name.slice(0, 60) : String(index + 1);
}
/** The parts of a structure by name, or undefined for a single value. */
function partsOf(value: unknown): Map<string, unknown> | undefined {
  if (Array.isArray(value) && value.some(isRecord))
    return new Map(value.map((item: unknown, i) => [itemName(item, i), item]));
  return isRecord(value) ? new Map(Object.entries(value)) : undefined;
}
const sayPart = (value: unknown, key: string) =>
  Array.isArray(value)
    ? value.map(sayOne).join(', ') || 'None'
    : key === 'type'
      ? sayValue(value)
      : sayOne(value);

/** What differs inside two structures, each part under its place, such as "Checks · Give 42 · weight". */
function sayDifferences(from: unknown, to: unknown, place: string[]): SaidChange[] {
  const name = place.join(' · ').replaceAll('_', ' ');
  const [old, now] = [partsOf(from), partsOf(to)];
  // A first version is read part by part. Deeper down, a part that came or went is one change.
  if ((old && now) || (place.length === 1 && (old ?? now))) {
    const keys = new Set([...(old?.keys() ?? []), ...(now?.keys() ?? [])]);
    return [...keys].flatMap((key) =>
      sayDifferences(old?.get(key), now?.get(key), [...place, key]),
    );
  }
  if (old ?? now) return [{ name, words: old && now ? 'Changed' : now ? 'Added' : 'Removed' }];
  const isNothing = (value: unknown) => value === null || value === undefined;
  const isId = (value: unknown) => id.safeParse(value).success;
  if (JSON.stringify(from) === JSON.stringify(to) || (isNothing(from) && isNothing(to))) return [];
  if (isId(from) || isId(to)) return [{ name, words: 'Changed' }];
  const key = place.at(-1) ?? '';
  return [
    {
      name,
      before: isNothing(from) ? null : sayPart(from, key),
      after: isNothing(to) ? null : sayPart(to, key),
    },
  ];
}

const emptySettings: Record<string, string> = {
  Temperature: 'Model default',
  'Max output tokens': 'Model default',
  'Thinking effort': 'Model default',
  Instructions: 'None',
  Skills: 'None',
  'Seed memory': 'None',
  Tools: 'Harness defaults without web',
};

/** What a harness build supports, from the catalogue entry it was registered with. */
const catalogue = z.object({
  settings: z.record(z.string(), z.looseObject({ support: z.string() })),
});
function saySupport(from: unknown, to: unknown): SaidChange[] {
  const [old, now] = [catalogue.safeParse(from).data, catalogue.safeParse(to).data];
  const supported = (entry: typeof old) =>
    Object.keys(entry?.settings ?? {}).filter((key) => entry?.settings[key]?.support === 'yes');
  const list = (keys: string[]) => keys.map(settingName).join(', ');
  const name = 'Supported settings';
  if (!now) return [{ name, words: 'Not recorded' }];
  if (!old) return [{ name, before: null, after: list(supported(now)) || 'None' }];
  const [had, has] = [supported(old), supported(now)];
  const added = has.filter((key) => !had.includes(key));
  const removed = had.filter((key) => !has.includes(key));
  const changed = has.filter(
    (key) =>
      had.includes(key) && JSON.stringify(old.settings[key]) !== JSON.stringify(now.settings[key]),
  );
  const words = [
    ...(added.length ? [`Added: ${list(added)}`] : []),
    ...(removed.length ? [`Removed: ${list(removed)}`] : []),
    ...(changed.length ? [`Details changed: ${list(changed)}`] : []),
  ];
  return words.length ? [{ name, words: words.join('. ') }] : [];
}

function sayChange({ part, name, before, after }: Differences[number]): SaidChange[] {
  const label = names[name] ?? inWords(name);
  if ((before && typeof before === 'object') || (after && typeof after === 'object'))
    return [{ name: label, words: 'Changed. The values are hidden.' }];
  const [from, to] = [structure(before), structure(after)];
  // A build is known by its version. Its image is only where the platform keeps it.
  if (part === 'harness' && name === 'image') return [];
  if (part === 'harness' && name === 'settings') return saySupport(from, to);
  if (name === 'Harness build')
    return [{ name, before: before && harnessText(before), after: after && harnessText(after) }];
  if (name === 'skills' || name === 'memory mode') {
    const modes = new Map(Object.entries(name === 'skills' ? skillModes : memoryModes));
    const mode = (value: string | null) => value && (modes.get(value) ?? inWords(value));
    return [
      {
        name: name === 'skills' ? 'Skill mode' : 'Memory',
        before: mode(before),
        after: mode(after),
      },
    ];
  }
  if (name === 'thinking effort')
    return [
      { name: label, before: before && effortName(before), after: after && effortName(after) },
    ];
  if (name === 'instructions')
    return [{ name: label, before: before || null, after: after || null }];
  const [some, others] = [ids.safeParse(from).data, ids.safeParse(to).data];
  if (some ?? others) {
    const added = others?.filter((one) => !some?.includes(one)).length ?? 0;
    const removed = some?.filter((one) => !others?.includes(one)).length ?? 0;
    return [
      {
        name: label,
        words: !some
          ? String(added)
          : `${String(others?.length ?? 0)} in all, ${String(added)} added, ${String(removed)} removed`,
      },
    ];
  }
  // The name of what the id stands for is a change of its own.
  if (id.safeParse(from ?? to).success && id.safeParse(to ?? from).success)
    return name === 'model entry id' ? [] : [{ name: label, words: before ? 'Changed' : 'Set' }];
  const isPlain = (value: unknown) => value === null || typeof value !== 'object';
  if (isPlain(from) && isPlain(to)) {
    const say =
      ['harness', 'settings', 'model'].includes(part) && name !== 'text' && name !== 'instructions'
        ? sayValue
        : sayOne;
    return [
      {
        name: label,
        before: from === null ? null : say(from),
        after: to === null ? null : say(to),
      },
    ];
  }
  return sayDifferences(from, to, [label]);
}

/**
 * The changes between two versions as people read them: only what differs, and no stored code. The
 * parts of a first version had no value before. Later, a part without one says so.
 */
export function sayChanges(changes: Differences, first: boolean): SaidChange[] {
  return changes
    .filter(({ before, after }) => before !== null || after !== null)
    .flatMap((change) => {
      const nothing = change.part === 'settings' ? emptySettings[inWords(change.name)] : undefined;
      return sayChange(change).map((said) =>
        first || said.words
          ? said
          : {
              ...said,
              before: said.before ?? nothing ?? 'Not recorded',
              after: said.after ?? nothing ?? null,
            },
      );
    });
}
const named = z.object({ id: z.string(), name: z.string() });
export const trail = z.object({
  entries: z.array(
    z.object({
      kind: kindSchema,
      itemId: z.string(),
      itemName: z.string(),
      versionId: z.string(),
      number: z.number().nullable(),
      at: z.string(),
      reason: z.string().nullable(),
      startedFromId: z.string().nullable(),
      savedById: z.string().nullable(),
      by: named.nullable(),
      differences,
      effect: z.object({
        kind: z.enum(['new_runs', 'rerun_task', 'rescore', 'none']),
        savedReplies: z.number(),
        free: z.boolean(),
      }),
      usedBy: z.object({
        configs: z.array(
          z.object({
            kind: z.enum(['model_config', 'harness_config']),
            configId: z.string(),
            name: z.string(),
            versionId: z.string(),
            number: z.number(),
          }),
        ),
        runs: z.array(
          z.object({ runId: z.string(), number: z.number(), experimentId: z.string() }),
        ),
      }),
    }),
  ),
  authors: z.array(named),
  total: z.number(),
  cursor: z.string().nullable(),
  countByPart: z.record(z.string(), z.number()),
}) satisfies z.ZodType<Trail>;
