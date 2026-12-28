import { configSettingsSchema } from '@goblet/api/config';
import { settingSchema } from '@goblet/api/capabilities';
import { parseTraceEvent } from '@goblet/contracts';
import { z } from 'zod';

const id = z.guid();
const named = z.object({ id, name: z.string() });
const reason = z.string().nullable();
const pair = { harnessBuildId: id, modelEntryId: id };
const version = z.object({
  configVersionId: id,
  name: z.string(),
  slug: z.string(),
  version: z.number(),
  reason,
  settings: configSettingsSchema,
});
const option = z.object({
  allowed: z.boolean(),
  reason,
  values: z.string().array().nullable(),
  min: z.number().nullable(),
  max: z.number().nullable(),
  default: settingSchema.shape.default.unwrap(),
  onlyWhen: settingSchema.shape.only_when.unwrap().nullable(),
  type: settingSchema.shape.type.unwrap().nullable(),
  appliedBy: settingSchema.shape.applied_by.unwrap().nullable(),
  maxCharacters: z.number().nullable(),
});
export const chatOptions = z.object({
  agents: named.extend({ slug: z.string(), profileId: id.nullable() }).array(),
  profiles: named
    .extend({
      versions: z.object({ id, number: z.number(), refusals: z.record(id, z.string()) }).array(),
    })
    .array(),
  liveConfigVersionId: id.nullable(),
  configs: version.extend(pair).array(),
  harnessBuilds: named.extend({ version: z.string(), reason }).array(),
  models: named.extend({ reason }).array(),
  pairs: z.object({ ...pair, reason, options: z.record(z.string(), option) }).array(),
  deployments: named.extend({ configVersionId: id.nullable(), enabled: z.boolean() }).array(),
});
export type Choices = z.infer<typeof chatOptions>;
const config = z.object({
  name: z.string(),
  version: z.number().nullable(),
  harness: z.string(),
  model: z.string(),
  settings: configSettingsSchema,
});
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
const deployed = version.extend({ harness: z.string(), model: z.string() });
export const liveConfigs = named
  .extend({ slug: z.string(), live: deployed.nullable(), chats: z.number(), calls: z.number() })
  .array();
export const history = z
  .object({
    id: z.number(),
    createdAt: z.iso.datetime(),
    changedBy: z.string(),
    state: z.enum(['live', 'previous']),
    config: deployed,
  })
  .array();
export const publication = z.object({ configVersionId: id, config });
