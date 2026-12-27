import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { Database } from '../database/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { SETTINGS, type Settings } from '../settings.js';
import { networkPolicyNames } from '../tasks/task.schema.js';
import { reasonToRefuseAddress, tidyAddress } from './addresses.js';
import {
  experimentLimitsSchema,
  limitNames,
  numberLimits,
  type Done,
  type ExperimentLimits,
  type LimitName,
  type LimitsInForce,
} from './experiment-limits.schema.js';

const withSaver = { savedBy: { select: { name: true } } } as const;
type Version = Prisma.ExperimentLimitsVersionGetPayload<{ include: typeof withSaver }>;

/** Reads the limits out of a version, which holds more. */
const storedLimits = experimentLimitsSchema.strip();

/** The largest whole number the database holds. */
const LARGEST = 2_147_483_647;

/** The most any experiment on the platform may use, as an admin last saved it. */
@Injectable()
export class ExperimentLimitsStore {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  /** The limits in force, and who set each. */
  async read(database: Prisma.TransactionClient = this.database): Promise<LimitsInForce> {
    const versions = await database.experimentLimitsVersion.findMany({
      include: withSaver,
      orderBy: { number: 'desc' },
    });
    const [newest] = versions;
    if (!newest) throw new Error('The migration that adds the first limits has not run');
    /** The save that came after the last version with another value. */
    const lastSet = (limit: LimitName): Done => {
      const change = versions.findIndex((version) => !isSame(version[limit], newest[limit]));
      return done(versions.at(change === -1 ? -1 : change - 1) ?? newest);
    };
    return {
      number: newest.number,
      saved: done(newest),
      limits: storedLimits.parse(newest),
      lastSet: {
        minutesPerTrial: lastSet('minutesPerTrial'),
        tokensPerTrial: lastSet('tokensPerTrial'),
        concurrentTrials: lastSet('concurrentTrials'),
        processors: lastSet('processors'),
        memoryGb: lastSet('memoryGb'),
        diskGb: lastSet('diskGb'),
        addresses: lastSet('addresses'),
      },
      widestNetworkPolicy: this.settings.widestNetworkPolicy,
    };
  }

  /**
   * Puts new limits in force as the next version. Nothing that runs already is touched. Throws the
   * reason when they make no sense.
   */
  async save(asked: ExperimentLimits, savedById: string): Promise<LimitsInForce> {
    const reasons = reasonsToRefuse(asked);
    if (reasons.length > 0) throw new BadRequestException(reasons.join(' '));
    const widest = this.settings.widestNetworkPolicy;
    if (widest === 'no_internet' && asked.addresses.length > 0) {
      throw new ConflictException(
        `The list of addresses must be empty: the widest network policy this platform allows is ${networkPolicyNames[widest]}.`,
      );
    }
    const addresses = [...new Set(asked.addresses.map(tidyAddress))].sort();
    const limits = { ...asked, addresses };
    return this.database.$transaction(async (transaction) => {
      // Saves take turns, so no two get the same number.
      await transaction.$executeRaw`
        LOCK TABLE "ExperimentLimitsVersion" IN SHARE ROW EXCLUSIVE MODE`;
      const { _max: last } = await transaction.experimentLimitsVersion.aggregate({
        _max: { number: true },
      });
      const number = (last.number ?? 0) + 1;
      await transaction.experimentLimitsVersion.create({ data: { ...limits, number, savedById } });
      return this.read(transaction);
    });
  }
}

/** Why an experiment may not use this much, with the limit and who set it. */
export function reasonOverLimit(
  { limits, lastSet }: LimitsInForce,
  limit: (typeof numberLimits)[number],
  asked: number,
): string | undefined {
  if (asked <= limits[limit]) return undefined;
  const shown = (value: number) => value.toLocaleString('en');
  const setBy = lastSet[limit].by ?? 'the platform';
  return `${limitNames[limit]}: ${shown(asked)} asked for, at most ${shown(limits[limit])}, set by ${setBy}.`;
}

function reasonsToRefuse(limits: ExperimentLimits): string[] {
  return [
    ...numberLimits.map((limit) => reasonToRefuseNumber(limit, limits[limit])),
    ...limits.addresses.map(reasonToRefuseAddress),
  ].filter((reason) => reason !== undefined);
}

function reasonToRefuseNumber(limit: LimitName, value: number): string | undefined {
  if (!Number.isInteger(value) || value <= 0) {
    return `${limitNames[limit]} must be a whole number above zero.`;
  }
  if (value > LARGEST) {
    return `${limitNames[limit]} must be at most ${LARGEST.toLocaleString('en')}.`;
  }
  return undefined;
}

function isSame(one: Version[LimitName], other: Version[LimitName]): boolean {
  return JSON.stringify(one) === JSON.stringify(other);
}

function done({ savedBy, savedAt }: Version): Done {
  return { by: savedBy?.name ?? null, at: savedAt.toISOString() };
}
