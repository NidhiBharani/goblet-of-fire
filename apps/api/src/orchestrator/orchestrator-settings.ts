import { z } from 'zod';
import { optional, parseOrExit } from '../settings.js';

const address = z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, ''));

/** What only the orchestrator needs. The defaults are those on the Settings sheet. */
const environment = z
  .object({
    PLATFORM_NAME: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/),
    DOCKER_PROXY_URL: address,
    GATEWAY_CONTROL_URL: address,
    GATEWAY_CONTAINER: z.string().min(1),
    EGRESS_CONTROL_URL: address,
    EGRESS_PROXY_CONTAINER: z.string().min(1),
    RUNNER_IMAGE_TAG: optional(z.string().default('local')),
    CONCURRENT_TRIALS: optional(z.coerce.number().int().positive().default(4)),
    PROXY_FAULTS_BEFORE_PAUSE: optional(z.coerce.number().int().positive().default(3)),
    PROXY_CHECK_SECONDS: optional(z.coerce.number().int().positive().max(2_000_000).default(30)),
    TRIAL_STOP_GRACE_SECONDS: optional(z.coerce.number().int().positive().default(10)),
    TRIAL_PROCESSES: optional(z.coerce.number().int().positive().default(256)),
  })
  .transform((env) => ({
    /** Tells this platform's containers and networks from another's on the same machine. */
    platformName: env.PLATFORM_NAME,
    dockerProxyUrl: env.DOCKER_PROXY_URL,
    gatewayControlUrl: env.GATEWAY_CONTROL_URL,
    gatewayContainer: env.GATEWAY_CONTAINER,
    egressControlUrl: env.EGRESS_CONTROL_URL,
    egressProxyContainer: env.EGRESS_PROXY_CONTAINER,
    runnerImageTag: env.RUNNER_IMAGE_TAG,
    concurrentTrials: env.CONCURRENT_TRIALS,
    proxyFaultsBeforePause: env.PROXY_FAULTS_BEFORE_PAUSE,
    proxyCheckMs: env.PROXY_CHECK_SECONDS * 1000,
    /** How long a container has to end by itself after the stop signal. */
    stopGraceSeconds: env.TRIAL_STOP_GRACE_SECONDS,
    processes: env.TRIAL_PROCESSES,
  }));

export type OrchestratorSettings = z.infer<typeof environment>;

export const ORCHESTRATOR_SETTINGS = Symbol('ORCHESTRATOR_SETTINGS');

export function readOrchestratorSettingsOrExit(env: NodeJS.ProcessEnv): OrchestratorSettings {
  return parseOrExit(environment, env);
}
