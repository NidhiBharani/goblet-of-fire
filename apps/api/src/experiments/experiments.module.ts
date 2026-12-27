import { Module } from '@nestjs/common';
import { ExperimentsController } from './experiments.controller.js';
import { Experiments } from './experiments.js';

@Module({ controllers: [ExperimentsController], providers: [Experiments] })
export class ExperimentsModule {}
