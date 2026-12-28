import { isStartingFile, type StartingFile } from '@goblet/contracts';
import { z } from 'zod';
import { typedText } from '../typed-text.js';

export const reasonSchema = typedText.pipe(
  z
    .string()
    .min(1, 'Give a reason for this version')
    .max(500)
    .regex(/^[^\r\n]+$/),
);
const versionSchema = z.object({
  id: z.string(),
  name: z.string(),
  versionId: z.string(),
  number: z.number(),
  note: z.string(),
  savedById: z.string().nullable(),
  startedFromId: z.string().nullable(),
  contentHash: z.string(),
  createdAt: z.iso.datetime(),
});
export const filesSchema = z.array(
  z.custom<StartingFile>(isStartingFile, 'A skill needs text files inside its folder.'),
);
export const skillUploadSchema = z.strictObject({ files: filesSchema, reason: reasonSchema });
export type SkillUpload = z.infer<typeof skillUploadSchema>;
export const skillSchema = versionSchema.extend({ description: z.string(), files: filesSchema });
export type SkillAnswer = z.infer<typeof skillSchema>;
export const skillListSchema = skillSchema.array();
export const skillDetailSchema = skillSchema.extend({ versions: skillListSchema });
const name = typedText.pipe(z.string().min(1));
export const seedMemoryChangeSchema = z.strictObject({
  text: typedText.pipe(z.string().min(1)),
  reason: reasonSchema,
});
export const newSeedMemorySchema = seedMemoryChangeSchema.extend({ name });
export type SeedMemoryChange = z.infer<typeof seedMemoryChangeSchema>;
export type NewSeedMemory = z.infer<typeof newSeedMemorySchema>;
export const seedMemorySchema = versionSchema.extend({ text: z.string() });
export type SeedMemoryAnswer = z.infer<typeof seedMemorySchema>;
export const seedMemoryListSchema = seedMemorySchema.array();
export const harnessSupportSchema = z.array(
  z.object({
    harnessBuildId: z.string(),
    name: z.string(),
    version: z.string(),
    instructions: z.boolean(),
    skills: z.boolean(),
    seedMemory: z.boolean(),
    maxCharacters: z.number().nullable(),
    overLimit: z.boolean(),
  }),
);
export const seedMemoryDetailSchema = seedMemorySchema.extend({
  harnessSupport: harnessSupportSchema,
  versions: seedMemoryListSchema,
});

const id = z.guid().toLowerCase();
export const profileChangeSchema = z.strictObject({
  instructions: typedText,
  seedMemoryVersionId: id.nullable().default(null),
  skillVersionIds: id.array().default([]),
  reason: reasonSchema,
});
export const newProfileSchema = profileChangeSchema.extend({ name, harnessName: name });
export type ProfileChange = z.infer<typeof profileChangeSchema>;
export type NewProfile = z.infer<typeof newProfileSchema>;
export const profileSchema = versionSchema.extend({
  harnessName: z.string().nullable(),
  ownerId: z.guid().optional(),
  archivedAt: z.iso.datetime().optional(),
  instructions: z.string(),
  seedMemoryVersionId: id.nullable(),
  skillVersionIds: id.array(),
  skills: skillListSchema,
  seedMemory: seedMemorySchema.nullable(),
});
export type ProfileAnswer = z.infer<typeof profileSchema>;
export const profileListSchema = profileSchema.array();
export const profileDetailSchema = profileSchema.extend({
  harnessSupport: harnessSupportSchema,
  versions: z.array(
    profileSchema.extend({
      /** Null for a version the platform made. */
      author: z.string().nullable(),
      /** How many configs have a version that holds this one, archived configs aside. */
      configCount: z.number(),
    }),
  ),
});

export const starterNames = ['Focused business', 'Mixed use', 'Coding', 'File analysis'] as const;
export const createProfileSchema = z.union([
  newProfileSchema,
  z.strictObject({ name, harnessName: name, starter: z.enum(starterNames), reason: reasonSchema }),
]);
export type CreateProfile = z.infer<typeof createProfileSchema>;
