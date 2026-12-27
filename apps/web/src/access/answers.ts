import { policyFields, projectRoleSchema, handOverSchema } from '@goblet/api/account';
import { z } from 'zod';

export const roles: Record<string, string> = {
  admin: 'Admin',
  engineer: 'Engineer',
  author: 'Author',
  reviewer: 'Reviewer',
  decision_maker: 'Decision maker',
};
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
const item = z.object({ id: z.guid(), projectId: z.guid(), name: z.string() });
export const owned = z.object({
  items: handOverSchema.shape.items.element.extend(item.shape).array(),
  openReviews: item.array(),
});
