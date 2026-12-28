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

export const confirmationSchema = passwordLinkSchema.extend({ password: z.string().optional() });
export type Confirmation = z.infer<typeof confirmationSchema>;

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
  customRoleNames: z.record(z.guid(), z.string()).optional(),
  /** Every role the person has anywhere. */
  roles: z.array(
    z.enum(['admin', 'engineer', 'author', 'reviewer', 'decision_maker']).or(z.guid()),
  ),
  /** Held wherever the person is. An admin holds everything here. */
  permissions: grants,
  /** The projects the person can open, with what they hold only there. */
  projects: z.array(
    z.object({
      demo: z.boolean().optional(),
      demoSource: z.string().optional(),
      id: z.string(),
      name: z.string(),
      permissions: grants,
    }),
  ),
});
export type SessionAnswer = z.infer<typeof sessionSchema>;

export const addressSchema = z.object({ email: email.pipe(z.email()) });
export const nameSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\r\n\0]+$/),
});
export const signUpSchema = addressSchema.extend({ ...nameSchema.shape, password: z.string() });
export type SignUp = z.infer<typeof signUpSchema>;
export const changePasswordSchema = z.object({
  currentPassword: z.string(),
  newPassword: z.string(),
});
export type ChangePassword = z.infer<typeof changePasswordSchema>;
export const accessRequestSchema = z.object({
  permission: z.enum(permissionNames),
  projectId: z.guid().optional(),
});
export type AccessRequest = z.infer<typeof accessRequestSchema>;

const duration = z.number().positive().max(365000);
export const policyFields = z.object({
  mode: z.enum(['open_with_approval', 'email_domains', 'invitation_only']),
  domains: z.array(z.string().trim().toLowerCase().pipe(z.hostname())),
  passwordMinLength: z.int().min(8).max(1024),
  signInTriesPerAccount: z.int().positive(),
  signInTriesPerAddress: z.int().positive(),
  signInPauseMinutes: duration,
  sessionDays: duration,
  confirmLinkHours: duration,
  resetLinkHours: duration,
  invitationLinkDays: duration,
});
export const accountSettingsSchema = policyFields.refine(
  (policy) => policy.mode !== 'email_domains' || policy.domains.length > 0,
  'Choose at least one email domain.',
);
export type AccountSettings = z.infer<typeof accountSettingsSchema>;
export type SignUpSettings = Pick<AccountSettings, 'mode' | 'passwordMinLength'>;
export type AccountState = 'unconfirmed' | 'pending' | 'active' | 'deactivated';
export interface AccountAnswer {
  id: string;
  name: string;
  email: string;
  pendingEmail: string | null;
  state: AccountState;
  confirmedAt: string | null;
}
export interface AccessContact {
  name: string;
  email?: string;
}

export const builtInProjectRole = z.enum(['engineer', 'author', 'reviewer', 'decision_maker']);
export const projectRoleSchema = builtInProjectRole.or(z.guid());
export type ProjectRoleName = z.infer<typeof projectRoleSchema>;
export const rolesSchema = z.object({ roles: z.array(projectRoleSchema) });
export const adminSchema = z.object({ admin: z.boolean() });
export const inviteSchema = z.union([
  addressSchema.extend({ admin: z.literal(true) }).strict(),
  addressSchema.extend({ projectId: z.guid(), role: projectRoleSchema }).strict(),
]);
export type Invite = z.infer<typeof inviteSchema>;
export const acceptSchema = nameSchema.extend({ token: z.string(), password: z.string() });
export type Accept = z.infer<typeof acceptSchema>;
export interface InvitationAnswer {
  id: string;
  email: string;
  projectId: string | null;
  project: string | null;
  role: ProjectRoleName;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  state: 'sent' | 'accepted' | 'expired' | 'cancelled';
}
export type InvitationDetails = InvitationAnswer & { passwordMinLength: number };
export type InviteResult =
  { outcome: 'invited'; id: string; link: string } | { outcome: 'role_added' };
export interface Person {
  id: string;
  name: string;
  email: string;
  admin: boolean;
  state: AccountState;
  roles: { projectId: string; role: ProjectRoleName }[];
  lastAdmin: boolean;
}
export const handOverSchema = z.object({
  toAccountId: z.guid(),
  items: z
    .array(
      z.object({
        kind: z.enum(['config', 'model_config', 'harness_config', 'task', 'experiment', 'profile']),
        id: z.guid(),
      }),
    )
    .min(1),
});
export type HandOver = z.infer<typeof handOverSchema>;
export type OwnedItem = HandOver['items'][number] & {
  projectId: string;
  name: string;
  createdBy: { id: string; name: string };
};
export interface OwnedAnswer {
  items: OwnedItem[];
  openReviews: { id: string; projectId: string; name: string }[];
}
