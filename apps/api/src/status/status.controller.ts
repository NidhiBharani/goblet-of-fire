import { Controller, Get, Inject } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import type { Status } from './status.schema.js';
import { StatusService } from './status.service.js';

@Controller('status')
export class StatusController {
  constructor(@Inject(StatusService) private readonly status: StatusService) {}

  @Get()
  @Needs('status.view')
  async read(): Promise<Status> {
    return this.status.read();
  }
}
