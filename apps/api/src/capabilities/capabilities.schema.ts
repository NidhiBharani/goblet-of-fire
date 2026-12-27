import { z } from 'zod';
import { typedText } from '../typed-text.js';

export const kindSchema = z.enum(['adapter', 'model_family', 'pair']);
const value = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const settingSchema = z
  .object({
    support: z.enum(['yes', 'conditional', 'no', 'unknown']),
    type: z.enum(['boolean', 'integer', 'number', 'enum', 'list']).optional(),
    values: z.array(z.string()).optional(),
    default: value.optional(),
    min: z.number().nullish(),
    max: z.number().nullish(),
    fixed: z.number().optional(),
    max_characters: z.number().optional(),
    only_when: z.record(z.string(), z.array(value)).optional(),
    reason: z.string().optional(),
    source: z.string().optional(),
    applied_by: z.enum(['adapter', 'gateway']).optional(),
    api: z.enum(['responses', 'chat_completions']).optional(),
    param: z.string().optional(),
  })
  .catchall(z.json());
export type Setting = z.infer<typeof settingSchema>;
const settings = z.record(z.string(), settingSchema);
const common = { name: z.string(), label: z.string(), settings };
export const familySchema = z
  .object({
    ...common,
    kind: z.literal('model_family'),
    match: z.array(z.string()),
    models: z.array(z.object({ match: z.array(z.string()), settings })).optional(),
    retired: z.array(z.object({ match: z.string(), date: z.string().optional() })).optional(),
  })
  .catchall(z.json());
export type Family = z.infer<typeof familySchema>;
export const adapterSchema = z
  .object({ ...common, kind: z.literal('adapter'), harness_versions: z.array(z.string()) })
  .catchall(z.json());
export const pairSchema = z
  .object({ kind: z.literal('pair'), adapter: z.string(), model: z.string(), settings })
  .catchall(z.json());
export const entrySchema = z.discriminatedUnion('kind', [adapterSchema, familySchema, pairSchema]);
export const versionFields = {
  id: z.string(),
  number: z.number(),
  note: z.string(),
  contentHash: z.string(),
  savedById: z.string().nullable(),
  savedBy: z.object({ name: z.string() }).nullable(),
  startedFromId: z.string().nullable(),
  createdAt: z.string(),
};
export const capabilityVersionSchema = z.object({
  ...versionFields,
  kind: kindSchema,
  name: z.string(),
  entry: entrySchema,
  harnessVersions: z.array(z.string()),
});
export type CapabilityVersion = z.infer<typeof capabilityVersionSchema>;
export const reason = typedText.pipe(
  z
    .string()
    .min(1, 'Give a reason')
    .max(500)
    .regex(/^[^\r\n]+$/),
);
export const editSchema = z.strictObject({
  baseNumber: z.int().nonnegative(),
  reason,
  entry: z.json(),
});

/** The entry's local limit can fill a missing capability. Keep documented sources intact. */
export function withOutputLimit(family: Family, limit: number | null) {
  const setting = family.settings.max_output_tokens;
  if (limit === null || (setting && setting.support !== 'unknown')) return family;
  const output: Setting = {
    support: 'yes',
    type: 'integer',
    min: 1,
    max: limit,
    source: 'Model entry',
  };
  return familySchema.parse({
    ...family,
    settings: { ...family.settings, max_output_tokens: output },
  });
}
