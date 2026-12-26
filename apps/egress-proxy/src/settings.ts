import { isIPv4 } from 'node:net';
import { z } from 'zod';

/** Compose passes a setting left out of .env as empty text. */
function optional<T extends z.ZodType>(setting: T) {
  return z.preprocess((value) => (value === '' ? undefined : value), setting);
}

/** One address, or a range such as 203.0.113.0/24. */
const range = z.union([
  z.cidrv4(),
  z.cidrv6(),
  z.ipv4().transform((address) => `${address}/32`),
  z.ipv6().transform((address) => `${address}/128`),
]);

const environment = z
  .object({
    CONTROL_HOST: z.string().min(1),
    PUBLIC_URL: optional(z.url({ protocol: /^https?$/ }).default('http://localhost')),
    EGRESS_REFUSED_ADDRESSES: optional(
      z
        .string()
        .default('')
        .transform((list) => list.split(',').flatMap((item) => item.trim() || []))
        .pipe(z.array(range)),
    ),
    STAND_IN_SITES: optional(z.enum(['0', '1']).default('0')),
  })
  .transform((env) => ({
    /** This service's own name on the egress control network. */
    controlHost: env.CONTROL_HOST,
    /** The host people open the platform at. No trial may reach it. */
    platformHost: new URL(env.PUBLIC_URL).hostname.replace(/^\[|\]$/g, ''),
    /** What no trial may reach either, as ranges. */
    refusedRanges: env.EGRESS_REFUSED_ADDRESSES.map(parseRange),
    /** For tests only: whether the addresses kept for tests count as public. */
    standInSites: env.STAND_IN_SITES === '1',
  }));

export interface Range {
  address: string;
  prefix: number;
  family: 'ipv4' | 'ipv6';
}

export function parseRange(cidr: string): Range {
  const [address = '', prefix] = cidr.split('/');
  return { address, prefix: Number(prefix), family: isIPv4(address) ? 'ipv4' : 'ipv6' };
}

export type Settings = z.infer<typeof environment>;

/** Reads the settings. When any is missing or wrong it names them all and ends the process. */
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
