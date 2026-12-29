import { compareConfigs, configPartNames } from '../configs/config-difference.js';
import { configSettingsSchema } from '../configs/config.schema.js';
import { contentHash } from '../content-hash.js';
import { versionContent } from '../tasks/task.schema.js';
import { partsOfTask } from '../tasks/versions.js';
import {
  taskParts,
  type Kind,
  type Part,
  type PartDifference,
  type Effect,
  type Version,
} from './trail.schema.js';

export interface SourceVersion extends Version {
  content: Record<string, unknown>;
  /** Display names and exact references, separate from the editable version content. */
  pins?: Record<string, { name: string; versions: { id: string; label: string }[] }>;
  config?: Parameters<typeof compareConfigs>[0];
}
export function identity({
  kind,
  itemId,
  itemName,
  versionId,
  at,
  number,
  startedFromId,
  savedById,
  reason,
}: SourceVersion): Version {
  return { kind, itemId, itemName, versionId, at, number, startedFromId, savedById, reason };
}

const hidden = { hidden: true } as const;
export function taskValues(content: Record<string, unknown>, answers: boolean) {
  const values = partsOfTask(versionContent.parse(content));
  if (answers) return values;
  const redactCriteria = (items: typeof values.criteria.criteria) =>
    items.map((c) => ({ ...c, passExample: hidden, failExample: hidden }));
  const redactChecks = (items: typeof values.checks.checks) =>
    items.map((c) => (c.type === 'unit_tests' ? { ...c, test_files: hidden } : c));
  return {
    ...values,
    answer: hidden,
    criteria: {
      ...values.criteria,
      criteria: redactCriteria(values.criteria.criteria),
      steps: values.criteria.steps.map((s) => ({ ...s, criteria: redactCriteria(s.criteria) })),
    },
    checks: {
      ...values.checks,
      checks: redactChecks(values.checks.checks),
      steps: values.checks.steps.map((s) => ({ ...s, checks: redactChecks(s.checks) })),
    },
  };
}
function text(value: unknown) {
  if (value === hidden) return hidden;
  if (value == null) return null;
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}
const partFor: Record<Kind, Part> = {
  model_entry: 'model',
  harness_build: 'harness',
  adapter_map: 'harness',
  config: 'settings',
  model_config: 'model',
  harness_config: 'harness',
  profile: 'settings',
  skill: 'settings',
  seed_memory: 'settings',
  task: 'question',
  task_set: 'question',
  judge: 'judge',
  diagnosis: 'settings',
};
function configPart(key: string): Part {
  if (key === 'model') return 'model';
  return key === 'harness' || key === 'harnessVersion' ? 'harness' : 'settings';
}
export function configChanges(
  changes: ReturnType<typeof compareConfigs>['differences'],
): PartDifference[] {
  return changes.map(({ part, name, from, to }) => ({
    part: configPart(part),
    name,
    before: text(from),
    after: text(to),
  }));
}
export function differences(
  a: SourceVersion | undefined,
  b: SourceVersion,
  answers: boolean,
): PartDifference[] {
  if (b.kind === 'diagnosis')
    return [
      {
        part: 'settings',
        name: 'Cause',
        before: text(a?.content['cause']),
        after: text(b.content['cause']),
      },
      {
        part: 'settings',
        name: 'Diagnosis source',
        before: text(a?.content['source']),
        after: text(b.content['source']),
      },
    ];
  if (b.config) {
    if (a?.config) return configChanges(compareConfigs(a.config, b.config).differences);
    const { harness, model, settings } = b.config;
    return Object.entries({
      harness: harness.name,
      harnessVersion: harness.version,
      model,
      ...settings,
    }).map(([key, value]) => ({
      part: configPart(key),
      name: Object.entries(configPartNames).find(([k]) => k === key)?.[1] ?? key,
      before: null,
      after: text(value),
    }));
  }
  if (b.kind === 'task') {
    const before = a && taskValues(a.content, answers);
    const after = taskValues(b.content, answers);
    const left = a && partsOfTask(versionContent.parse(a.content));
    const right = partsOfTask(versionContent.parse(b.content));
    return taskParts
      .filter(
        (part) =>
          !left || contentHash({ value: left[part] }) !== contentHash({ value: right[part] }),
      )
      .map((part) => ({
        part,
        name: part,
        before: text(before?.[part]),
        after: text(after[part]),
      }));
  }
  // A version draft stores nested settings. The trail compares the individual choices.
  if (b.kind === 'model_config' || b.kind === 'harness_config') {
    const entries = (content: Record<string, unknown>): Record<string, unknown> => {
      const { settings, ...pin } = content;
      return typeof settings === 'object' && settings ? { ...pin, ...settings } : pin;
    };
    const before = entries(a?.content ?? {});
    return Object.entries(entries(b.content)).flatMap(([key, value]) => {
      if (a && contentHash({ value: before[key] }) === contentHash({ value })) return [];
      const pin = b.pins?.[key];
      const labels = (v: SourceVersion | undefined) =>
        v?.pins?.[key]?.versions.map((version) => version.label).join(', ') || null;
      return [
        {
          part:
            key === 'modelEntryVersionId'
              ? 'model'
              : key === 'harnessBuildId'
                ? 'harness'
                : 'settings',
          name: pin?.name ?? key.replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase()),
          before: pin ? labels(a) : text(before[key]),
          after: pin ? labels(b) : text(value),
        },
      ];
    });
  }
  return Object.keys({ ...a?.content, ...b.content }).flatMap((key) => {
    const before = a?.content[key],
      after = b.content[key];
    if (a && contentHash({ value: before }) === contentHash({ value: after })) return [];
    return [
      {
        part: partFor[b.kind],
        name: key.replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase()),
        before: text(before),
        after: text(after),
      },
    ];
  });
}
export function compare(a: SourceVersion, b: SourceVersion, answers: boolean) {
  const changes = differences(a, b, answers);
  const parts = new Set(differences(undefined, b, answers).map((d) => d.part));
  return {
    a: identity(a),
    b: identity(b),
    differences: changes,
    unchanged: [...parts].filter((p) => !changes.some((d) => d.part === p)),
    oneThingChanged: ['config', 'model_config', 'harness_config'].includes(b.kind)
      ? changes.length === 1
      : null,
  };
}
export function effect(kind: Kind, changes: PartDifference[], savedReplies = 0): Effect {
  if (changes.length) {
    if (['config', 'model_config', 'harness_config', 'adapter_map'].includes(kind))
      return { kind: 'new_runs', savedReplies: 0, free: false };
    if (kind === 'task' && changes.some((d) => d.part === 'question'))
      return { kind: 'rerun_task', savedReplies: 0, free: false };
    if (kind === 'task' || kind === 'judge')
      return { kind: 'rescore', savedReplies, free: changes.every((d) => d.part === 'checks') };
  }
  return { kind: 'none', savedReplies: 0, free: true };
}
export function comparedConfig(
  harness: { name: string; version: string },
  model: string,
  settings: unknown,
) {
  return { harness, model, settings: configSettingsSchema.parse(settings) };
}
