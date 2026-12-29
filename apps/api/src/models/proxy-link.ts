import { recordActivity } from '../platform/activity.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { seal, unseal } from '../secrets/secret-box.js';
import { SETTINGS, type Settings } from '../settings.js';
import {
  limit,
  proxyChange,
  proxyLimits,
  testResult,
  type ProxyAnswer,
  type ProxyTestAnswer,
} from './models.schema.js';

const override = proxyChange.omit({ confirmed: true }).partial();
type Override = z.infer<typeof override>;
export const reported = z.object({
  name: z.string(),
  realModel: z.string().nullable(),
  contextWindow: limit,
  maxOutputTokens: limit,
  inputPricePerMillion: z.number().nonnegative().nullable(),
  outputPricePerMillion: z.number().nonnegative().nullable(),
  toolCalls: z.boolean().nullable(),
});
export type Reported = z.infer<typeof reported>;
const discovery = z.object({ result: testResult, models: z.array(reported) });
const messages = {
  ok: 'Connected to the proxy link.',
  wrong_address: 'Could not reach the proxy. Check its address.',
  key_refused: 'The proxy refused the key.',
  no_models: 'The proxy has no models for this key.',
};

/** Only send to gateway control. Never pass this object to a trial or an API response. */
export async function controlLink(
  database: Prisma.TransactionClient,
  settings: Settings,
  change: Override = {},
) {
  const saved = await database.proxyLink.findUnique({ where: { id: 1 } });
  const current = saved?.address ?? settings.proxyAddress;
  const address = change.address ?? current;
  if (!address) return undefined;
  const key =
    change.key ??
    (address !== current
      ? undefined
      : saved?.encryptedKey
        ? unseal(saved.encryptedKey, settings.secretsKey, 'proxy:' + address)
        : settings.proxyKey);
  return {
    address,
    key,
    limits: change.limits ?? proxyLimits.partial().parse(saved?.limits ?? {}),
    revision: saved?.savedAt.getTime() ?? 0,
  };
}

/** Allow a queued platform call time to reach the proxy, plus its own response window. */
export function platformTimeoutSeconds(
  settings: Settings,
  link: Awaited<ReturnType<typeof controlLink>>,
) {
  const seconds = link?.limits.timeoutSeconds ?? settings.proxyDefaults.timeoutSeconds;
  return Math.min(2_100_000, Math.ceil(seconds * 2) + 5);
}

export async function discover(
  database: Database,
  settings: Settings,
  change: Override = {},
): Promise<z.infer<typeof discovery>> {
  const link = await controlLink(database, settings, change);
  try {
    const response = await fetch(new URL('/models', settings.gatewayControlUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ link }),
      redirect: 'error',
      signal: AbortSignal.timeout(11000),
    });
    return discovery.parse(await response.json());
  } catch {
    return { result: 'wrong_address', models: [] };
  }
}

@Controller('proxy-link')
export class ProxyLinkController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  @Get()
  @Needs('proxy.configure')
  async read(): Promise<ProxyAnswer> {
    const saved = await this.database.proxyLink.findUnique({ where: { id: 1 } });
    return {
      defaults: this.settings.proxyDefaults,
      limits: proxyLimits.partial().parse(saved?.limits ?? {}),
      address: saved?.address ?? this.settings.proxyAddress ?? null,
      keySet: !!(saved?.encryptedKey ?? this.settings.proxyKey),
      source: saved?.address ? 'saved' : 'env',
      savedAt: saved?.savedAt.toISOString() ?? null,
    };
  }

  @Put()
  @Needs('proxy.configure')
  async save(
    @CurrentCaller() caller: Caller,
    @Body({ schema: proxyChange }) change: z.infer<typeof proxyChange>,
  ) {
    if (!change.key) {
      const current = await this.read();
      if (current.address !== change.address || (!current.keySet && !change.limits))
        throw new BadRequestException('Give the key for this proxy address.');
    }
    if (!change.confirmed && (await this.database.trial.count({ where: { state: 'running' } })))
      throw new ConflictException('Trials are running. Confirm the proxy link change.');
    const data = {
      ...(change.limits && { limits: change.limits }),
      ...(change.key && {
        address: change.address,
        encryptedKey: seal(change.key, this.settings.secretsKey, 'proxy:' + change.address),
      }),
    };
    await this.database.$transaction(async (tx) => {
      await tx.proxyLink.upsert({ where: { id: 1 }, create: data, update: data });
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'setting_changed',
        targetKind: 'settings',
        targetId: null,
        targetName: 'Proxy link',
      });
    });
    return this.read();
  }

  @Post('test')
  @Needs('proxy.configure')
  async test(@Body() body: unknown): Promise<ProxyTestAnswer> {
    const parsed = override.safeParse(body ?? {});
    const { result, models } = parsed.success
      ? await discover(this.database, this.settings, parsed.data)
      : { result: 'wrong_address' as const, models: [] };
    return { result, message: messages[result], modelCount: models.length };
  }
}
