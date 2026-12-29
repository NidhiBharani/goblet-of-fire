import { ItemsController } from './platform/items.controller.js';
import { SetupController } from './platform/setup.controller.js';
import { RolesController } from './platform/roles.controller.js';
import { ActivityController } from './platform/activity.controller.js';
import { AddedRepliesController } from './judge/added-replies.controller.js';
import { CapabilityTestsController } from './models/capability-tests.controller.js';
import { ReviewsController } from './reviews/reviews.controller.js';
import { PolicyController } from './reviews/policy.controller.js';
import { ScoreVersionsController } from './judge/score-versions.controller.js';
import { JudgesController } from './judge/judges.controller.js';
import { DraftsController } from './trail/drafts.controller.js';
import { TrailController } from './trail/trail.controller.js';
import { ApiKeysController } from './chat/api-keys.controller.js';
import { ApiController, chatBodyError } from './chat/api.controller.js';
import { ChatController } from './chat/chat.controller.js';
import { DeploymentsController } from './chat/deployments.controller.js';
import { Chats } from './chat/chats.js';
import { ChatConfigs } from './chat/config.js';
import { DiscoveryModule } from '@nestjs/core';
import { OperationsController } from './mcp/operations.controller.js';
import { OracleValidationController } from './tasks/oracle-validation.controller.js';
import { OracleGradesController } from './judge/oracle-grades.controller.js';
import { OracleReviewsController } from './reviews/oracle-reviews.controller.js';
import { ImportsController } from './tasks/imports.controller.js';
import { SetsController } from './tasks/sets.controller.js';
import { PlatformCalls } from './models/platform-calls.js';
import { AssignmentsController } from './models/assignments.controller.js';
import { ProxyLinkController } from './models/proxy-link.js';
import { ModelsController } from './models/models.controller.js';
import 'reflect-metadata';
import { AdapterSettings } from './configs/adapter-settings.js';
import {
  Module,
  StandardSchemaValidationPipe,
  type DynamicModule,
  type Type,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AccountsModule } from './accounts/accounts.module.js';
import { AgentsController } from './agents/agents.controller.js';
import { AdaptersController } from './adapters/adapters.controller.js';
import { CapabilitiesController } from './capabilities/capabilities.controller.js';
import { LibraryController } from './configs/library.controller.js';
import { ComponentsController } from './configs/components.controller.js';
import { ConfigPartsController } from './configs/config-parts.controller.js';
import { ConfigsController } from './configs/configs.controller.js';
import { DatabaseModule } from './database/database.module.js';
import { ExperimentLimitsModule } from './experiment-limits/experiment-limits.module.js';
import { ExperimentsModule } from './experiments/experiments.module.js';
import { HealthController } from './health.controller.js';
import { SkillsController } from './profiles/skills.controller.js';
import { SeedMemoriesController } from './profiles/seed-memories.controller.js';
import { ProfilesController } from './profiles/profiles.controller.js';
import { CopiesController } from './projects/copies.controller.js';
import { ProjectsController } from './projects/projects.controller.js';
import { RedisModule } from './redis/redis.module.js';
import { SettingsModule, type Settings } from './settings.js';
import { StatusModule } from './status/status.module.js';
import { TasksController } from './tasks/tasks.controller.js';
import { TrialsModule } from './trials/trials.module.js';

@Module({})
class AppModule {
  static with(settings: Settings, controllers: Type[]): DynamicModule {
    return {
      module: AppModule,
      imports: [
        DiscoveryModule,
        SettingsModule.with(settings),
        DatabaseModule,
        RedisModule,
        AccountsModule,
        StatusModule,
        TrialsModule,
        ExperimentLimitsModule,
        ExperimentsModule,
      ],
      providers: [ChatConfigs, Chats, PlatformCalls, AdapterSettings],
      controllers: [
        OperationsController,
        OracleGradesController,
        OracleValidationController,
        OracleReviewsController,
        HealthController,
        SetupController,
        ItemsController,
        RolesController,
        ActivityController,
        TrailController,
        DraftsController,
        ApiController,
        ApiKeysController,
        ChatController,
        DeploymentsController,
        ProjectsController,
        CopiesController,
        ProfilesController,
        SeedMemoriesController,
        SkillsController,
        AgentsController,
        ModelsController,
        CapabilityTestsController,
        AssignmentsController,
        JudgesController,
        AddedRepliesController,
        ScoreVersionsController,
        ProxyLinkController,
        CapabilitiesController,
        ConfigsController,
        ConfigPartsController,
        ComponentsController,
        LibraryController,
        AdaptersController,
        TasksController,
        PolicyController,
        ReviewsController,
        ImportsController,
        SetsController,
        ...controllers,
      ],
    };
  }
}

/**
 * Builds the API without listening, so tests and the entry point start it the same way. Tests may
 * add controllers of their own, to call the access rules on routes that do not exist yet.
 */
export async function createApp(
  settings: Settings,
  controllers: Type[] = [],
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.with(settings, controllers),
  );
  // Only Caddy reaches the API, and it reports the visitor's own address.
  app.set('trust proxy', 1);
  // A private task draft carries its UTF-8 input and reference files inline.
  app.useBodyParser('json', {
    limit: '10mb',
    type: (req) =>
      req.method === 'PUT' &&
      /^\/api\/projects\/[^/?]+\/tasks\/[^/?]+\/draft\/?(?:\?|$)/.test(req.url ?? '') &&
      req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() === 'application/json',
  });
  // Parse at the usual limit before the public API's error handler. Controller filters run too late.
  app.useBodyParser('json');
  app.use('/api/v1', chatBodyError);
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableShutdownHooks();
  return app;
}
