import { Module, type DynamicModule } from '@nestjs/common';
import { z } from 'zod';
import { proxyAddress } from './models/models.schema.js';
import { networkPolicySchema } from './tasks/task.schema.js';
import { trialTermsSchema } from './trials/trial.schema.js';

/** Compose passes a setting left out of .env as empty text. */
export function optional<T extends z.ZodType>(setting: T) {
  return z.preprocess((value) => (value === '' ? undefined : value), setting);
}

const terms = trialTermsSchema.shape;

/** The defaults are those on the Settings sheet. */
const environment = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    GRADING_URL: z.url({ protocol: /^https?$/ }),
    GATEWAY_CONTROL_URL: z.url({ protocol: /^https?$/ }),
    SECRETS_KEY: optional(z.string().optional()),
    PROVIDER_SILENCE_SECONDS: optional(z.coerce.number().positive().max(2_000_000).default(1800)),
    PROXY_CONCURRENCY: optional(z.coerce.number().int().positive().default(4)),
    PROVIDER_RETRIES: optional(z.coerce.number().int().nonnegative().default(3)),
    RETRY_WAIT_SECONDS: optional(z.coerce.number().positive().max(2_000_000).default(1)),
    RATE_LIMIT_WAIT_SECONDS: optional(z.coerce.number().positive().max(2_000_000).default(240)),
    PROXY_LINK_URL: optional(proxyAddress.optional()),
    PROXY_LINK_KEY: optional(z.string().optional()),
    CANNED_MODEL: optional(z.enum(['0', '1']).default('0')),
    ADMIN_EMAIL: z.email().toLowerCase(),
    PUBLIC_URL: optional(z.url({ protocol: /^https?$/ }).default('http://localhost:8080')),
    FIRST_ADMIN_LINK_HOURS: optional(z.coerce.number().positive().default(24)),
    PASSWORD_MIN_LENGTH: optional(z.coerce.number().int().min(8).default(12)),
    SIGN_IN_TRIES_PER_ACCOUNT: optional(z.coerce.number().int().positive().default(10)),
    SIGN_IN_TRIES_PER_ADDRESS: optional(z.coerce.number().int().positive().default(10)),
    SIGN_IN_PAUSE_MINUTES: optional(z.coerce.number().positive().default(15)),
    INBOX_HOST: optional(z.string().default('mailpit')),
    INBOX_SMTP_PORT: optional(z.coerce.number().int().positive().default(1025)),
    CONFIRM_LINK_HOURS: optional(z.coerce.number().positive().default(24)),
    RESET_LINK_HOURS: optional(z.coerce.number().positive().default(1)),
    INVITATION_LINK_DAYS: optional(z.coerce.number().positive().default(7)),
    SESSION_DAYS: optional(z.coerce.number().positive().default(7)),
    CONCURRENT_TRIALS: optional(z.coerce.number().int().positive().default(4)),
    WIDEST_NETWORK_POLICY: optional(networkPolicySchema.default('no_internet')),
    TRIAL_TIME_LIMIT_MINUTES: optional(z.coerce.number().pipe(terms.timeLimitMinutes).default(10)),
    TRIAL_PROCESSORS: optional(z.coerce.number().pipe(terms.processors).default(2)),
    TRIAL_MEMORY_GB: optional(z.coerce.number().pipe(terms.memoryGb).default(4)),
    TRIAL_DISK_GB: optional(z.coerce.number().pipe(terms.diskGb).default(10)),
    PLATFORM_FAULT_RETRIES: optional(z.coerce.number().pipe(terms.platformFaultRetries).default(3)),
    TASKS_FOLDER: optional(z.string().optional()),
    HARNESSES_FOLDER: optional(z.string().default('harnesses')),
    TEST_ACCOUNTS_PASSWORD: optional(z.string().optional()),
    CONCURRENT_CHATS: optional(z.coerce.number().int().positive().default(4)),
    CHAT_IDLE_MINUTES: optional(z.coerce.number().positive().default(30)),
    TEST_TASKS: optional(z.enum(['0', '1']).default('0')),
  })
  .transform((env) => ({
    concurrentChats: env.CONCURRENT_CHATS,
    chatIdleMs: env.CHAT_IDLE_MINUTES * 60000,
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    gradingUrl: env.GRADING_URL,
    gatewayControlUrl: env.GATEWAY_CONTROL_URL,
    secretsKey: env.SECRETS_KEY,
    proxyDefaults: {
      timeoutSeconds: env.PROVIDER_SILENCE_SECONDS,
      concurrency: env.PROXY_CONCURRENCY,
      retries: env.PROVIDER_RETRIES,
      retryWaitSeconds: Math.min(30, env.RETRY_WAIT_SECONDS),
      rateLimitWaitSeconds: env.RATE_LIMIT_WAIT_SECONDS,
    },
    proxyAddress: env.CANNED_MODEL === '1' ? 'http://canned-model:3000/v1' : env.PROXY_LINK_URL,
    proxyKey: env.CANNED_MODEL === '1' ? undefined : env.PROXY_LINK_KEY,
    adminEmail: env.ADMIN_EMAIL,
    publicUrl: env.PUBLIC_URL,
    firstAdminLinkHours: env.FIRST_ADMIN_LINK_HOURS,
    passwordMinLength: env.PASSWORD_MIN_LENGTH,
    signInTriesPerAccount: env.SIGN_IN_TRIES_PER_ACCOUNT,
    signInTriesPerAddress: env.SIGN_IN_TRIES_PER_ADDRESS,
    signInPauseMinutes: env.SIGN_IN_PAUSE_MINUTES,
    inboxHost: env.INBOX_HOST,
    inboxSmtpPort: env.INBOX_SMTP_PORT,
    confirmLinkHours: env.CONFIRM_LINK_HOURS,
    resetLinkHours: env.RESET_LINK_HOURS,
    invitationLinkDays: env.INVITATION_LINK_DAYS,
    sessionDays: env.SESSION_DAYS,
    /** A trial of a task version that asks for more is refused. */
    workerLimit: env.CONCURRENT_TRIALS,
    widestNetworkPolicy: env.WIDEST_NETWORK_POLICY,
    /** The terms of a trial, in an experiment or not. */
    defaultTrialTerms: {
      timeLimitMinutes: env.TRIAL_TIME_LIMIT_MINUTES,
      processors: env.TRIAL_PROCESSORS,
      memoryGb: env.TRIAL_MEMORY_GB,
      diskGb: env.TRIAL_DISK_GB,
      platformFaultRetries: env.PLATFORM_FAULT_RETRIES,
    },
    /** An operator may mount a private import directory. Setup never reads it. */
    tasksFolder: env.TASKS_FOLDER,
    /** Holds one folder for each harness, with its manifest. Only setup reads it. */
    harnessesFolder: env.HARNESSES_FOLDER,
    /** Off unless set: setup then makes accounts for tests. */
    testAccountsPassword: env.TEST_ACCOUNTS_PASSWORD,
    /** Off unless set: setup then adds what tests of trials and experiments run. */
    testTasks: env.TEST_TASKS === '1',
  }));

export type Settings = z.infer<typeof environment>;

/** Reads the settings the API, setup and the orchestrator share. */
export function readSettingsOrExit(env: NodeJS.ProcessEnv): Settings {
  return parseOrExit(environment, env);
}

/**
 * Reads the settings a service needs. When any is missing or wrong it names them all and ends the
 * process, so a service never runs half configured. Values are never printed: some are secret.
 */
export function parseOrExit<T extends z.ZodType>(schema: T, env: NodeJS.ProcessEnv): z.output<T> {
  const result = schema.safeParse(env);
  if (result.success) return result.data;

  const names = new Set(result.error.issues.map((issue) => String(issue.path[0])));
  console.error('Cannot start. Check these settings (.env.example describes each one):');
  for (const name of names) {
    console.error(`  ${name}: ${env[name] ? 'the value is not valid' : 'missing'}`);
  }
  process.exit(1);
}

export const SETTINGS = Symbol('SETTINGS');

@Module({})
export class SettingsModule {
  static with(settings: Settings): DynamicModule {
    return {
      module: SettingsModule,
      global: true,
      providers: [{ provide: SETTINGS, useValue: settings }],
      exports: [SETTINGS],
    };
  }
}
