import { z } from 'zod';

/** Text a person types. JSONB takes neither a null character nor half of a surrogate pair. */
export const typedText = z
  .string()
  .refine((text) => text.isWellFormed() && !text.includes('\0'), 'Remove the unreadable character')
  .trim();

/** One line that says why something was changed. */
export const reasonText = (missing: string) =>
  typedText.pipe(
    z
      .string()
      .min(1, missing)
      .max(500)
      .regex(/^[^\r\n]+$/),
  );
