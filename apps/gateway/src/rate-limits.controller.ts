import { Controller, Get, Inject } from '@nestjs/common';
import { RateLimits } from './rate-limits.js';

@Controller('rate-limits')
export class RateLimitsController {
  constructor(@Inject(RateLimits) private readonly rateLimits: RateLimits) {}

  /** The models no new trial should start on yet. */
  @Get()
  read(): { models: string[] } {
    return { models: this.rateLimits.current() };
  }
}
