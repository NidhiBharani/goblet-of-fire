import { Module } from '@nestjs/common';
import { TrialQueue } from './trial-queue.js';
import { TrialsController } from './trials.controller.js';
import { Trials } from './trials.js';

@Module({ controllers: [TrialsController], providers: [Trials, TrialQueue] })
export class TrialsModule {}
