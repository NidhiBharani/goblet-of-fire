import { Body, Controller, Get, Inject, Post } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { IN_ANY_PROJECT, Needs } from '../access/needs.js';
import {
  experimentLimitsSchema,
  type ExperimentLimits,
  type LimitsInForce,
  type LimitsVersion,
} from './experiment-limits.schema.js';
import { ExperimentLimitsStore } from './experiment-limits.js';

@Controller('experiment-limits')
export class ExperimentLimitsController {
  constructor(@Inject(ExperimentLimitsStore) private readonly store: ExperimentLimitsStore) {}

  /** The limits are the same in every project, so anyone who can run an experiment may read them. */
  @Get()
  @Needs('experiment.run', IN_ANY_PROJECT)
  async read(): Promise<LimitsInForce> {
    return this.store.read();
  }

  /** Editors need the token ceiling without access to other limits or their history. */
  @Get('token-budget')
  @Needs('config.edit', IN_ANY_PROJECT)
  async tokenBudget() {
    const {
      limits: { tokensPerTrial },
    } = await this.store.read();
    return { tokensPerTrial };
  }

  @Get('versions')
  @Needs('limits.configure')
  async versions(): Promise<LimitsVersion[]> {
    return this.store.versions();
  }

  @Post()
  @Needs('limits.configure')
  async save(
    @Body({ schema: experimentLimitsSchema }) limits: ExperimentLimits,
    @CurrentCaller() caller: Caller,
  ): Promise<LimitsInForce> {
    return this.store.save(limits, caller.id);
  }
}
