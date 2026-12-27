import { z } from 'zod';

/** Text a person types. JSONB takes neither a null character nor half of a surrogate pair. */
export const typedText = z
  .string()
  .refine((text) => text.isWellFormed() && !text.includes('\0'), 'Remove the unreadable character')
  .trim();
