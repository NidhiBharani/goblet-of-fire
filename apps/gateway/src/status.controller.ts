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
}
