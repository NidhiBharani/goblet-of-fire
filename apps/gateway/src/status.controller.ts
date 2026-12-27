import { Body, Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { z } from 'zod';
import { linkSchema, SETTINGS, upstreamFor, type Settings, type Upstream } from './settings.js';

@Controller('status')
export class StatusController {
  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  /** Whether model calls have somewhere to go. It does not say that the proxy link answers. */
  @Get()
  read(): { proxy_link: Upstream['kind'] } {
    return { proxy_link: this.settings.upstream.kind };
  }

  /** Asks the link that trials use for its model list, without calling a model. */
  @Post('proxy-link')
  @HttpCode(200)
  async check(@Body() body: unknown): Promise<{ reachable: boolean }> {
    const parsed = z.object({ link: linkSchema.optional() }).safeParse(body);
    if (!parsed.success) return { reachable: false };
    const upstream = upstreamFor(this.settings, parsed.data.link);
    if (upstream.kind === 'not_set') return { reachable: false };
    try {
      const response = await fetch(`${upstream.url}/models`, {
        headers: upstream.kind === 'set' ? { authorization: `Bearer ${upstream.key}` } : {},
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      await response.body?.cancel();
      return { reachable: response.ok };
    } catch {
      return { reachable: false };
    }
  }
}
