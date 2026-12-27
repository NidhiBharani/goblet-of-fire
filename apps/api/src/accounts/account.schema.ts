import { z } from 'zod';
import { permissionNames } from '../access/permissions.js';

/** An address as accounts are stored under it. PostgreSQL cannot hold a null character. */
const email = z
  .string()
  .refine((value) => !value.includes('\0'), 'Remove the null character')
  .transform((value) => value.trim().toLowerCase());

/** What `POST /api/session` takes. */
export const signInSchema = z.object({ email, password: z.string() });
export type SignIn = z.infer<typeof signInSchema>;

/** What `POST /api/password-link/read` takes. */
export const passwordLinkSchema = z.object({ token: z.string() });
export type PasswordLink = z.infer<typeof passwordLinkSchema>;

/** What `POST /api/password-link/read` answers. */
export const passwordLinkOwnerSchema = z.object({
  email: z.string(),
  passwordMinLength: z.number(),
});
export type PasswordLinkOwner = z.infer<typeof passwordLinkOwnerSchema>;

/** What `POST /api/password-link/use` takes. */
export const newPasswordSchema = z.object({ token: z.string(), password: z.string() });
export type NewPassword = z.infer<typeof newPasswordSchema>;

const grants = z.partialRecord(z.enum(permissionNames), z.enum(['yes', 'own', 'not-own']));

/** What `GET /api/session` answers: who is signed in, and what they may do. */
export const sessionSchema = z.object({
  account: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  /** Every role the person has anywhere. */
  roles: z.array(z.enum(['admin', 'engineer', 'author', 'reviewer', 'decision_maker'])),
  /** Held wherever the person is. An admin holds everything here. */
  permissions: grants,
  /** The projects the person can open, with what they hold only there. */
  projects: z.array(z.object({ id: z.string(), name: z.string(), permissions: grants })),
});
export type SessionAnswer = z.infer<typeof sessionSchema>;
