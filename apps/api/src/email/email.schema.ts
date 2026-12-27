import { z } from 'zod';
import { typedText } from '../typed-text.js';

export const emailKinds = {
  email_confirmation: {
    required: true,
    subject: 'Email confirmation',
    intro: 'Confirm your address to finish signing up or changing your email.',
  },
  password_reset: {
    required: true,
    subject: 'Password reset',
    intro:
      'Use this link once to set a new password. If you did not ask for it, ignore this email.',
  },
  invitation: {
    required: true,
    subject: 'Invitation to Goblet of Fire',
    intro: 'Set a password to accept your invitation.',
  },
  access_change: { required: true, subject: 'Account access', intro: 'Your access has changed.' },
  access_request: {
    required: false,
    subject: 'Access requested',
    intro: 'Please review this request for access.',
  },
  review_request: {
    required: false,
    subject: 'Task review requested',
    intro: 'A task is ready for your review.',
  },
  review_outcome: {
    required: false,
    subject: 'Task review finished',
    intro: 'The reviewer has made a decision on your task.',
  },
  experiment_status: {
    required: false,
    subject: 'Experiment status',
    intro: 'Your experiment has changed state.',
  },
  shared_page: {
    required: false,
    subject: 'Page shared with you',
    intro: 'Sign in to open the shared page.',
  },
  model_change: {
    required: false,
    subject: 'Model changed',
    intro: 'A model has been retired or the proxy name now points to another model.',
  },
  budget_alert: {
    required: false,
    subject: 'Project budget alert',
    intro: 'This project has used most of its budget.',
  },
  live_config_change: {
    required: false,
    subject: 'Live config changed',
    intro: 'Chat and the API now use a different config.',
  },
  results_affected: {
    required: false,
    subject: 'Results affected',
    intro:
      'A version used in your experiment has changed. Check which results need another run or a rescore.',
  },
};
export type EmailKind = keyof typeof emailKinds;
export const mailServerSchema = z.object({
  host: typedText.regex(/^[\w.:-]+$/),
  port: z.int().min(1).max(65535),
  security: z.enum(['none', 'starttls', 'tls']),
  username: typedText.default(''),
  password: z.string().optional(),
  from: z.email(),
});
export type MailServerInput = z.infer<typeof mailServerSchema>;
export type MailServerAnswer = Omit<MailServerInput, 'password'> & {
  passwordSet: boolean;
  testInbox: boolean;
};
export type Delivery = { success: true } | { success: false; error: string };
export interface EmailAnswer {
  id: string;
  kind: EmailKind;
  to: string;
  state: 'waiting' | 'sent' | 'failed';
  tries: number;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
  nextAt: string | null;
  expiresAt: string | null;
  canSendAgain: boolean;
}
export const testEmailSchema = z.object({ to: z.email() });

export const pageSchema = z.object({
  type: z.enum(['task', 'review', 'report', 'trial']),
  id: z.guid(),
});
export type Page = z.infer<typeof pageSchema>;
export const shareSchema = pageSchema.extend({
  version: z.int().positive().optional(),
  'awaiting-diagnosis': z.enum(['counted-as-failures', 'left-out']).optional(),
  toAccountId: z.guid(),
  message: typedText.max(500).default(''),
});
export type Share = z.infer<typeof shareSchema>;
export interface Recipient {
  id: string;
  name: string;
  email: string;
}
export interface ShareAnswer {
  id: string;
}
export interface ShareStatus {
  state: 'waiting' | 'sent' | 'failed';
  tries: number;
}

export const emailChoice = z.object({
  kind: z.enum(Object.keys(emailKinds).filter((k): k is EmailKind => Object.hasOwn(emailKinds, k))),
  required: z.boolean(),
  on: z.boolean(),
});
export const emailChanges = z.array(emailChoice.partial({ required: true }).strict());
export type EmailChoice = z.infer<typeof emailChoice>;
