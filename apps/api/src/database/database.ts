import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/prisma/client.js';
import { SETTINGS, type Settings } from '../settings.js';

/** What reads and writes: the pool itself, or the transaction in progress. */
export type Tx = Prisma.TransactionClient;

@Injectable()
export class Database extends PrismaClient implements OnApplicationShutdown {
  constructor(@Inject(SETTINGS) settings: Settings) {
    super({
      adapter: new PrismaPg({
        connectionString: settings.databaseUrl,
        // Otherwise a server that accepts and says nothing is waited for without end.
        connectionTimeoutMillis: 5_000,
        // Compiling a query took most of a second, for queries that then ran in a tenth of one.
        options: '-c jit=off',
      }),
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
