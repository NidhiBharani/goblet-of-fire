import { z } from 'zod';

/** Compose passes a setting left out of .env as empty text. */
function optional<T extends z.ZodType>(setting: T) {
  return z.preprocess((value) => (value === '' ? undefined : value), setting);
}

const address = z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, ''));

/** Node cannot wait longer than this in one go. */
const seconds = z.coerce.number().positive().max(2_000_000);

/** Where calls go: the proxy link, the canned model in its place, or nowhere yet. */
export type Upstream =
  | { kind: 'set'; url: string; key: string; responses?: boolean }
  | { kind: 'canned_model'; url: string }
  | { kind: 'not_set' };

function chooseUpstream(env: {
  CANNED_MODEL: '0' | '1';
  CANNED_MODEL_URL: string;
  PROXY_LINK_URL?: string | undefined;
  PROXY_LINK_KEY?: string | undefined;
}): Upstream {
  if (env.CANNED_MODEL === '1') return { kind: 'canned_model', url: env.CANNED_MODEL_URL };
  const { PROXY_LINK_URL: url, PROXY_LINK_KEY: key } = env;
  return url === undefined || key === undefined ? { kind: 'not_set' } : { kind: 'set', url, key };
}

const environment = z
  .object({
    ALLOW_LIVE_MODEL_CALLS: optional(z.enum(['0', '1']).default('0')),
    OPENAI_API_KEY: optional(
      z
        .string()
        .regex(/^[\x21-\x7e]+$/)
        .optional(),
    ),
    CONTROL_HOST: z.string().min(1),
    PROXY_LINK_URL: optional(address.optional()),
    // A key with a space or a line break in it cannot go in a header.
    PROXY_LINK_KEY: optional(
      z
        .string()
        .regex(/^[\x21-\x7e]+$/)
        .optional(),
    ),
    CANNED_MODEL: optional(z.enum(['0', '1']).default('0')),
    CANNED_MODEL_URL: optional(address.default('http://canned-model:3000/v1')),
    PROXY_CONCURRENCY: optional(z.coerce.number().int().positive().default(4)),
    PROVIDER_RETRIES: optional(z.coerce.number().int().nonnegative().default(3)),
    RETRY_WAIT_SECONDS: optional(seconds.default(1)),
    RATE_LIMIT_WAIT_SECONDS: optional(seconds.default(240)),
    PROVIDER_SILENCE_SECONDS: optional(seconds.default(1800)),
  })
  .transform((env) => ({
    /** This service's own name or address on the control network. */
    controlHost: env.CONTROL_HOST,
    upstream: chooseUpstream(env),
    allowLive: env.ALLOW_LIVE_MODEL_CALLS === '1' && env.CANNED_MODEL !== '1',
    openAI:
      env.OPENAI_API_KEY && env.CANNED_MODEL !== '1'
        ? { url: 'https://api.openai.com/v1', key: env.OPENAI_API_KEY }
        : undefined,
    concurrency: env.PROXY_CONCURRENCY,
    providerRetries: env.PROVIDER_RETRIES,
    /** The wait before the first retry. Each one after it is twice as long. */
    retryWaitMs: env.RETRY_WAIT_SECONDS * 1000,
    /** The longest one call waits on rate limits, all together. */
    rateLimitWaitMs: env.RATE_LIMIT_WAIT_SECONDS * 1000,
    /** The longest the proxy link may say nothing during a call. */
    providerSilenceMs: env.PROVIDER_SILENCE_SECONDS * 1000,
  }));

export type Settings = z.infer<typeof environment>;

/**
 * Reads the settings. When any is missing or wrong it names them all and ends the process. Values
 * are never printed: one is secret.
 */
export function readSettingsOrExit(env: NodeJS.ProcessEnv): Settings {
  const result = environment.safeParse(env);
  if (result.success) return result.data;

  const names = new Set(result.error.issues.map((issue) => String(issue.path[0])));
  console.error('Cannot start. Check these settings (.env.example describes each one):');
  for (const name of names) {
    console.error(`  ${name}: ${env[name] ? 'the value is not valid' : 'missing'}`);
  }
  process.exit(1);
}

export const SETTINGS = Symbol('SETTINGS');

/** Control supplies the link again with each attempt or platform call, including after a restart. */
export const linkSchema = z.object({
  revision: z.int().nonnegative().optional(),
  limits: z
    .strictObject({
      concurrency: z.int().positive(),
      timeoutSeconds: z.number().positive().max(2_000_000),
      retries: z.int().nonnegative(),
      retryWaitSeconds: z.number().positive().max(30),
      rateLimitWaitSeconds: z.number().positive().max(2_000_000),
    })
    .partial()
    .optional(),
  address,
  key: z
    .string()
    .regex(/^[\x21-\x7e]+$/)
    .optional(),
});

export function requestLimits(
  settings: Settings,
  link?: z.infer<typeof linkSchema>,
  timeout?: number | null,
) {
  const limits = link?.limits;
  return {
    concurrency: limits?.concurrency ?? settings.concurrency,
    revision: link?.revision ?? 0,
    silenceMs: (timeout ?? limits?.timeoutSeconds ?? settings.providerSilenceMs / 1000) * 1000,
    retries: limits?.retries ?? settings.providerRetries,
    retryWaitMs: limits?.retryWaitSeconds ? limits.retryWaitSeconds * 1000 : settings.retryWaitMs,
    rateLimitWaitMs: limits?.rateLimitWaitSeconds
      ? limits.rateLimitWaitSeconds * 1000
      : settings.rateLimitWaitMs,
  };
}

/** Model calls require explicit opt-in. Discovery and health checks do not run inference. */
export function modelUpstream(
  settings: Settings,
  model: string,
  link?: z.infer<typeof linkSchema>,
): Upstream {
  const target = upstreamFor(settings, link);
  if (settings.upstream.kind === 'canned_model') {
    // Even a saved external address cannot escape the scripted test network.
    if (
      target.kind === 'set' &&
      new URL(target.url).hostname === new URL(settings.upstream.url).hostname
    )
      return target;
    return settings.upstream;
  }
  if (!settings.allowLive) return { kind: 'not_set' };
  if (model === 'gpt-6-luna')
    return settings.openAI
      ? { kind: 'set', responses: true, ...settings.openAI }
      : { kind: 'not_set' };
  return target;
}

export function upstreamFor(settings: Settings, link?: z.infer<typeof linkSchema>): Upstream {
  if (!link) return settings.upstream;
  return link.key
    ? { kind: 'set', url: link.address, key: link.key }
    : { kind: 'canned_model', url: link.address };
}
