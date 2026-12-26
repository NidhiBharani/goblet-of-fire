import { Controller, Get, Inject } from '@nestjs/common';
import type { Status } from './status.schema.js';
import { StatusService } from './status.service.js';

@Controller('status')
export class StatusController {
  constructor(@Inject(StatusService) private readonly status: StatusService) {}

  @Get()
  async read(): Promise<Status> {
    return this.status.read();
  }
}
