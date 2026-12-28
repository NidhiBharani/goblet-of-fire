import {
  configSettingsSchema,
  modelSettingsSchema,
  harnessSettingsSchema,
  configOverridesSchema,
} from '@goblet/api/config';
import { settingSchema } from '@goblet/api/capabilities';
import { parseTraceEvent } from '@goblet/contracts';
import { z } from 'zod';

const id = z.guid();
const named = z.object({ id, name: z.string() });
const reason = z.string().nullable();
const pair = { harnessBuildId: id, modelEntryId: id };
const version = z.object({ versionId: id, configId: id, number: z.int(), name: z.string() });
export const chatOptions = z.object({
  modelConfigs: version
    .extend({ modelEntryVersionId: id, model: z.string(), settings: modelSettingsSchema })
    .array(),
  harnessConfigs: version
    .extend({
      harnessBuildId: id,
      harness: z.object({ name: z.string(), version: z.string() }),
      settings: harnessSettingsSchema.partial({
        instructions: true,
        skillVersionIds: true,
        seedMemoryVersionId: true,
      }),
    })
    .array(),
  deployments: named
    .extend({
      configVersionId: id.nullable(),
      modelConfigVersionId: id.nullable(),
      harnessConfigVersionId: id.nullable(),
      configName: z.string().nullable(),
      enabled: z.boolean(),
    })
    .array(),
});
export type Choices = z.infer<typeof chatOptions>;
const config = z.object({
  modelConfigVersionId: id.optional(),
  harnessConfigVersionId: id.optional(),
  overrides: configOverridesSchema.optional(),
  harnessSettings: harnessSettingsSchema.optional(),
  name: z.string(),
  version: z.number().nullable(),
  harness: z.string(),
  model: z.string(),
  settings: configSettingsSchema,
});
const optionsSchema = z.record(
  z.string(),
  z.object({
    allowed: z.boolean(),
    reason: z.string().nullable(),
    type: settingSchema.shape.type.unwrap().nullable(),
    values: z.string().array().nullable(),
    min: z.number().nullable(),
    max: z.number().nullable(),
    default: settingSchema.shape.default.unwrap(),
    onlyWhen: settingSchema.shape.only_when.unwrap().nullable(),
    appliedBy: settingSchema.shape.applied_by.unwrap().nullable(),
    maxCharacters: z.number().nullable(),
  }),
);
export const chatPreview = config.extend({ options: optionsSchema, warnings: z.string().array() });
export const conversation = z.object({
  id,
  deploymentId: id.nullable(),
  deploymentName: z.string().nullable(),
  configVersionId: id.nullable(),
  config: config.extend(pair),
  state: z.enum(['starting', 'ready', 'replying', 'ended']),
  reason,
  sessions: z
    .object({
      id,
      number: z.number(),
      replies: z
        .object({
          id,
          text: z.string(),
          reply: z.string().nullable(),
          failed: z.boolean(),
          files: z.object({ path: z.string(), content: z.string().nullable() }).array(),
        })
        .array(),
    })
    .array(),
});
export type Chat = z.infer<typeof conversation>;
export const conversations = conversation
  .omit({ sessions: true, deploymentName: true })
  .extend({ createdAt: z.iso.datetime() })
  .array();
export const details = z.object({
  steps: z.array(z.unknown().transform((event) => parseTraceEvent(event))),
  seconds: z.number().nullable(),
  tokens: z.number().nullable(),
  cost: z.number().nullable(),
});
