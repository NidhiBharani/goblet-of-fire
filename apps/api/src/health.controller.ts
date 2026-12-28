import { Controller, Get } from '@nestjs/common';
import { NeedsNoSignIn } from './access/needs.js';

/** For the container health check: up or down and no detail, because it needs no sign-in. */
@Controller('health')
export class HealthController {
  @Get()
  @NeedsNoSignIn()
  read(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
