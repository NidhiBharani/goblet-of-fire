import { Global, Module } from '@nestjs/common';
import { Database } from './database.js';

/** One connection pool for the whole API. */
@Global()
@Module({ providers: [Database], exports: [Database] })
export class DatabaseModule {}
