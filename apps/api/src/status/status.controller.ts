import { Controller, Get, Inject } from '@nestjs/common';
import { StatusService, type DependencyStatus } from './status.service.js';

@Controller('status')
export class StatusController {
  constructor(@Inject(StatusService) private readonly status: StatusService) {}

  @Get()
  async read(): Promise<{ dependencies: DependencyStatus[] }> {
    return { dependencies: await this.status.dependencies() };
  }
}
