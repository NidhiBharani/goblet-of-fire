import { policyFields, projectRoleSchema, handOverSchema } from '@goblet/api/account';
import { z } from 'zod';

export const roles: Record<keyof typeof roleHints, string> & Record<string, string> = {
  admin: 'Admin',
  engineer: 'Engineer',
  author: 'Author',
  reviewer: 'Reviewer',
  decision_maker: 'Decision maker',
};
/** What a role is for, where one is given. The permissions behind it are in docs/prd/permissions.md. */
export const roleHints = {
  admin: 'Can do everything in every project, and manages people, models and settings',
  engineer: 'Can build configs and agents, and run experiments',
  author: 'Can write tasks and rubrics, and see results',
  reviewer: 'Can review tasks written by others',
  decision_maker: 'Can read reports, chat with configs and record decisions',
};
/** Several names in one sentence. */
export const listed = (words: string[]) =>
  new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(words);
export const signup = policyFields.pick({ mode: true, passwordMinLength: true });
export const contacts = z.array(z.object({ name: z.string(), email: z.string().optional() }));
const person = z.object({
  id: z.guid(),
  name: z.string(),
  email: z.string(),
  state: z.enum(['active', 'pending', 'unconfirmed', 'deactivated']),
});
export const account = person.extend({
  pendingEmail: z.string().nullable(),
  confirmedAt: z.string().nullable(),
});
export const people = person
  .extend({
    admin: z.boolean(),
    lastAdmin: z.boolean(),
    roles: z.array(z.object({ projectId: z.guid(), role: projectRoleSchema })),
  })
  .array();
export const invitation = z.object({
  id: z.guid(),
  email: z.string(),
  projectId: z.guid().nullable(),
  project: z.string().nullable(),
  role: projectRoleSchema.or(z.literal('admin')),
  state: z.enum(['sent', 'accepted', 'cancelled', 'expired']),
  expiresAt: z.string(),
  invitedBy: z.string(),
  createdAt: z.string(),
});
/** The link is given once, when the invitation is sent. */
export const issuedInvitation = z.object({ id: z.guid(), link: z.url() });
const item = z.object({ id: z.guid(), projectId: z.guid(), name: z.string() });
export const owned = z.object({
  items: handOverSchema.shape.items.element.extend(item.shape).array(),
  openReviews: item.array(),
});
