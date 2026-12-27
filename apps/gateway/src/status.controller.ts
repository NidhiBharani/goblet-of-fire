import { Controller, Get, Inject } from '@nestjs/common';
import { SETTINGS, type Settings, type Upstream } from './settings.js';

@Controller('status')
export class StatusController {
  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  /** Whether model calls have somewhere to go. It does not say that the proxy link answers. */
  @Get()
  read(): { proxy_link: Upstream['kind'] } {
    return { proxy_link: this.settings.upstream.kind };
  }

  /** Ask for the model list with the same key, without calling a model. */
  @Get('proxy-link')
  async check(): Promise<{ reachable: boolean }> {
    const { upstream } = this.settings;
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
