import { Module, type DynamicModule } from '@nestjs/common';
import { z } from 'zod';

const environment = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    GRADING_URL: z.url({ protocol: /^https?$/ }),
  })
  .transform((env) => ({
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    gradingUrl: env.GRADING_URL,
  }));

export type Settings = z.infer<typeof environment>;

/**
 * Reads the settings a service needs. When any is missing or wrong it names them all and ends the
 * process, so a service never runs half configured. Values are never printed: some are secret.
 */
export function readSettingsOrExit(env: NodeJS.ProcessEnv): Settings {
  const result = environment.safeParse(env);
  if (result.success) return result.data;

  const names = new Set(result.error.issues.map((issue) => String(issue.path[0])));
  console.error('Cannot start. Check these settings in .env (.env.example describes each one):');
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
