import { applyFamily } from '../models/versions.js';
import { familySchema } from './capabilities.schema.js';
import { Query } from '@nestjs/common';
import { configOptions } from './check-config.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { contentHash } from '../content-hash.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { editSchema, kindSchema } from './capabilities.schema.js';
import { checkedEntry } from './entries.js';

const include = { savedBy: { select: { name: true } } };
const versions = 'capability-entries/:kind/:name/versions';

@Controller()
export class CapabilitiesController {
  constructor(@Inject(Database) private readonly database: Database) {}
  @Get('config-options')
  @Needs('adapter.view')
  async options(
    @Query('harnessBuildId', { schema: z.guid() }) harnessBuildId: string,
    @Query('modelEntryId', { schema: z.guid() }) modelEntryId: string,
  ) {
    return (await configOptions(this.database, { harnessBuildId, modelEntryId })).options;
  }

  @Get('capability-entries')
  @Needs('adapter.view')
  list() {
    return this.database.capabilityEntry.findMany({
      include,
      distinct: ['kind', 'name'],
      orderBy: [{ kind: 'asc' }, { name: 'asc' }, { number: 'desc' }],
    });
  }

  @Get(versions)
  @Needs('adapter.view')
  history(
    @Param('kind', { schema: kindSchema }) kind: z.infer<typeof kindSchema>,
    @Param('name') name: string,
  ) {
    return this.database.capabilityEntry.findMany({
      include,
      where: { kind, name },
      orderBy: { number: 'desc' },
    });
  }

  @Post(versions)
  @Needs('adapter.manage')
  save(
    @Param('kind') kind: string,
    @Param('name') name: string,
    @Body({ schema: editSchema }) change: z.infer<typeof editSchema>,
    @CurrentCaller() caller: Caller,
  ) {
    const entry = checkedEntry(change.entry);
    if (entry.kind !== kind || (Object.hasOwn(entry, 'name') && entry.name !== name))
      throw new BadRequestException('entry.kind and entry.name must match the address.');
    return this.database.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE "CapabilityEntry" IN SHARE ROW EXCLUSIVE MODE`;
      const last = await tx.capabilityEntry.findFirst({
        where: { kind: entry.kind, name },
        orderBy: { number: 'desc' },
      });
      if ((last?.number ?? 0) !== change.baseNumber)
        throw new ConflictException('Reload the newest version before saving.');
      if (entry.kind === 'model_family')
        await applyFamily(
          tx,
          entry,
          last ? familySchema.parse(last.entry) : undefined,
          change.reason,
          caller.id,
        );
      return tx.capabilityEntry.create({
        include,
        data: {
          name,
          kind: entry.kind,
          number: change.baseNumber + 1,
          entry: toJson(entry),
          harnessVersions: entry.kind === 'adapter' ? entry.harness_versions : [],
          contentHash: contentHash(entry),
          savedById: caller.id,
          startedFromId: last?.id ?? null,
          note: change.reason,
        },
      });
    });
  }
}
