import { mailServerSchema } from '@goblet/api/email';
import { z } from 'zod';

/** What `GET /api/mail-server` answers. The checklist and the form read the same one. */
export const mailServer = mailServerSchema
  .omit({ password: true })
  .extend({ passwordSet: z.boolean(), testInbox: z.boolean() });
