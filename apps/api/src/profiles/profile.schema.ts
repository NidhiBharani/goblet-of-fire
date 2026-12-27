import { isStartingFile, type StartingFile } from '@goblet/contracts';
import { z } from 'zod';
import { typedText } from '../typed-text.js';

export const reasonSchema = typedText.pipe(
  z.string().min(1, 'Give a reason for this version').max(500),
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
