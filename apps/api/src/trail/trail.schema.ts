import type { ComparisonResult } from '@goblet/contracts';
import { z } from 'zod';
import type { ConfigVersionAnswer } from '../configs/config.schema.js';
import type { TaskVersionAnswer } from '../tasks/task.schema.js';
import { reasonSchema } from '../profiles/profile.schema.js';

export const editable = z.enum([
  'config',
  'model_config',
  'harness_config',
  'model_entry',
  'profile',
  'skill',
  'seed_memory',
  'task',
]);
export const kindSchema = z.enum([
  ...editable.options,
  'harness_build',
  'adapter_map',
  'task_set',
  'judge',
  'diagnosis',
]);
export type Kind = z.infer<typeof kindSchema>;
export const taskParts = ['question', 'reasoning', 'answer', 'criteria', 'checks'] as const;
export const partSchema = z.enum(['model', 'harness', 'settings', ...taskParts, 'judge']);
export type Part = z.infer<typeof partSchema>;
export const trailQuery = z.object({
  changed: partSchema.optional(),
  by: z.union([z.guid(), z.literal('platform')]).optional(),
  kind: kindSchema.optional(),
  itemId: z.guid().optional(),
  cursor: z.guid().optional(),
});
export const comparisonQuery = z.object({ kind: kindSchema, a: z.guid(), b: z.guid() });
export const runQuery = z.object({
  'awaiting-diagnosis': z.enum(['counted-as-failures', 'left-out']).default('counted-as-failures'),
});
export const startDraft = z.strictObject({ kind: editable, fromVersionId: z.guid() });
export const saveDraft = z.strictObject({
  reason: reasonSchema,
  seenVersionId: z.guid().nullable(),
});
export const draftBody = z.record(z.string(), z.json());
export type Draft = {
  id: string;
  kind: z.infer<typeof editable>;
  itemId: string;
  basedOnVersionId: string | null;
  content: z.infer<typeof draftBody>;
  warnings: string[];
  modelEntryId?: string;
};
export type Hidden = { hidden: true };
export interface PartDifference {
  part: Part;
  name: string;
  before: string | null | Hidden;
  after: string | null | Hidden;
}
export interface Effect {
  kind: 'new_runs' | 'rerun_task' | 'rescore' | 'none';
  savedReplies: number;
  free: boolean;
}
export interface Version {
  kind: Kind;
  itemId: string;
  itemName: string;
  versionId: string;
  number: number | null;
  at: string;
  reason: string | null;
  startedFromId: string | null;
  savedById: string | null;
}
export interface Review {
  differences: PartDifference[];
  effect: Effect;
  newer: null | { version: Version; differences: PartDifference[] };
  warnings: string[];
}
export interface Comparison {
  a: Version;
  b: Version;
  differences: PartDifference[];
  unchanged: Part[];
  oneThingChanged: boolean | null;
}
export interface NamedItem {
  id: string;
  name: string;
}
export interface TrailEntry extends Version {
  by: NamedItem | null;
  differences: PartDifference[];
  effect: Effect;
  usedBy: {
    configs: {
      kind: 'model_config' | 'harness_config' | 'config';
      configId: string;
      name: string;
      versionId: string;
      number: number;
    }[];
    runs: { runId: string; number: number; experimentId: string }[];
  };
}
export interface Trail {
  entries: TrailEntry[];
  total: number;
  authors: NamedItem[];
  countByPart: Record<string, number>;
  cursor: string | null;
}
export interface ConfigHistory extends ConfigVersionAnswer {
  differences: PartDifference[];
  runs: {
    runId: string;
    number: number;
    experiment: NamedItem;
    scoreVersion?: number;
    role: 'baseline' | 'compared';
    verdict: ComparisonResult['comparisons'][number]['verdict'] | null;
  }[];
}
export interface TaskHistory extends TaskVersionAnswer {
  runs: TrailEntry['usedBy']['runs'];
  savedById: string | null;
  startedFromId: string | null;
  differences: PartDifference[];
  effect: Effect;
  parts: Record<
    (typeof taskParts)[number],
    { state: 'first' | 'changed' | 'unchanged'; since: number; value: unknown }
  >;
}
