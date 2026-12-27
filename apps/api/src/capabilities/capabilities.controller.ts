import { Controller, Get, Inject } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';

@Controller()
export class CapabilitiesController {
  constructor(@Inject(Database) private readonly database: Database) {}
  @Get('capability-entries')
  @Needs('adapter.view')
  list() {
    return this.database.capabilityEntry.findMany({
      distinct: ['kind', 'name'],
      orderBy: [{ kind: 'asc' }, { name: 'asc' }, { number: 'desc' }],
    });
  }
}
