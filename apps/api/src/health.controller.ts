import { Controller, Get } from '@nestjs/common';

/** For the container health check: up or down and no detail, because it needs no sign-in. */
@Controller('health')
export class HealthController {
  @Get()
  read(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
