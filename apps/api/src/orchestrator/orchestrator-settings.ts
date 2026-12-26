import { z } from 'zod';
import { optional, parseOrExit } from '../settings.js';

const GIB = 1024 ** 3;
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
    PLATFORM_FAULT_RETRIES: optional(z.coerce.number().int().min(0).max(10).default(3)),
    TRIAL_TIME_LIMIT_MINUTES: optional(z.coerce.number().positive().default(10)),
    TRIAL_STOP_GRACE_SECONDS: optional(z.coerce.number().int().positive().default(10)),
    TRIAL_PROCESSORS: optional(z.coerce.number().positive().default(2)),
    TRIAL_MEMORY_GB: optional(z.coerce.number().positive().default(4)),
    TRIAL_DISK_GB: optional(z.coerce.number().positive().default(10)),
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
    platformFaultRetries: env.PLATFORM_FAULT_RETRIES,
    timeLimitSeconds: Math.ceil(env.TRIAL_TIME_LIMIT_MINUTES * 60),
    /** How long a container has to end by itself after the stop signal. */
    stopGraceSeconds: env.TRIAL_STOP_GRACE_SECONDS,
    processors: env.TRIAL_PROCESSORS,
    memoryBytes: Math.floor(env.TRIAL_MEMORY_GB * GIB),
    /** For the workspace and the harness home together, the only places a trial can write. */
    diskBytes: Math.floor(env.TRIAL_DISK_GB * GIB),
    processes: env.TRIAL_PROCESSES,
  }));

export type OrchestratorSettings = z.infer<typeof environment>;

export const ORCHESTRATOR_SETTINGS = Symbol('ORCHESTRATOR_SETTINGS');

export function readOrchestratorSettingsOrExit(env: NodeJS.ProcessEnv): OrchestratorSettings {
  return parseOrExit(environment, env);
}
