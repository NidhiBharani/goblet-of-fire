import { channelPair } from './channel-pair.js';
import { containsRow } from './contains-row.js';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Controller, Get } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { Needs } from '../src/access/needs.js';
import { activityPage } from '../src/platform/platform.schema.js';
import { taskListSchema } from '../src/tasks/task.schema.js';
import { trialSchema } from '../src/trials/trial.schema.js';
import {
  adminEmail,
  newPassword,
  Platform,
  usePasswordLink,
  versionsToRun,
  Visitor,
  type Answer,
  type StartedApi,
  startApi,
} from './platform.js';
import { startGradingService, type RunningService } from './services.js';

type Grant = 'yes' | 'own' | 'not-own' | undefined;

interface Row {
  permission: string;
  everywhere: boolean;
  admin: Grant;
  engineer: Grant;
  author: Grant;
  reviewer: Grant;
  decision_maker: Grant;
}

/** The Permissions sheet, as the PRD holds it. */
const sheet = readSheet();

const emptyPlan = {
  baselineId: null,
  compared: [],
  hypothesis: '',
  tasks: [],
  trialsPerTask: { main: 5, other: 5 },
};

type Access =
  /** Open to anyone, signed in or not. */
  | 'open'
  | 'key'
  | 'sign out'
  /** Any account, even one with no role. */
  | 'any account'
  /** The row of the sheet the route follows, and what to send. */
  | {
      permission: string;
      /** Where to call when `addressOf` cannot fill the route's own address. */
      at?: (project: Project) => string;
      body?: (project: Project) => object;
      /** Whoever may call it gets this refusal, for a reason that is not who they are. */
      refusedWith?: 400 | 404 | 409 | 422 | 502;
      also?: string;
      /**
       * Its address is called as it is written, so that it finds nothing: no review exists until the
       * orchestrator validates a task, and a deletion would take what the other routes read.
       * reviews.test.ts covers the live roles.
       */
      missingTarget?: boolean;
    };

/** A project with something in it to call each route about. */
interface Project {
  channel: Awaited<ReturnType<typeof channelPair>>['pair'];
  taskId: string;
  modelEntryId: string;
  seedMemoryId: string;
  skillId: string;
  id: string;
  configVersionId: string;
  taskVersionId: string;
  trialId: string;
  experimentId: string;
}

const inProject =
  (rest: (project: Project) => string) =>
  (project: Project): string =>
    `/api/projects/${project.id}/${rest(project)}`;

/** The address of a route about this project. A part of it that names nothing here stays as written. */
function addressOf(route: string, access: Access, project: Project): string {
  const [, pattern = ''] = route.split(' ');
  if (typeof access !== 'object' || access.missingTarget) return pattern;
  if (access.at) return access.at(project);
  const { id, taskId, taskVersionId, trialId, experimentId, modelEntryId } = project;
  const parts: Record<string, string> = {
    projectId: id,
    setId: id,
    taskId,
    versionId: taskVersionId,
    taskVersionId,
    trialId,
    // No cross-check, regrade or run has these ids.
    crossCheckId: trialId,
    assessmentId: trialId,
    scoreId: experimentId,
    runId: experimentId,
    experimentId,
    modelEntryId,
    number: '1',
  };
  return pattern.replace(/:(\w+)/g, (written, name: string) => parts[name] ?? written);
}

const reason = 'Prepare a comparison';
const files = [
  {
    path: 'SKILL.md',
    content: '---\nname: monthly-report\ndescription: Produce a report\n---\nCount the rows.',
  },
];
function componentRoutes(kind: 'model' | 'harness'): Record<string, Access> {
  const path = kind + '-configs';
  const versions = kind + '-config-versions';
  const project = '/api/projects/:projectId/';
  const view = 'config.view';
  const edit = 'config.edit';
  return {
    ['GET ' + project + path]: { permission: view },
    ['GET ' + project + versions]: { permission: view },
    ['GET ' + project + path + '/:configId']: {
      permission: view,
      at: inProject(() => path + '/' + randomUUID()),
      refusedWith: 404,
    },
    ['GET ' + project + versions + '/:versionId']: {
      permission: view,
      at: inProject(() => versions + '/' + randomUUID()),
      refusedWith: 404,
    },
    ['POST ' + project + path]: {
      permission: edit,
      body: () => ({}),
      refusedWith: 400,
    },
    ['POST ' + project + path + '/:id/copy']: {
      permission: view,
      also: edit,
      at: inProject(() => path + '/' + randomUUID() + '/copy'),
      body: ({ id }) => ({ projectId: id }),
      refusedWith: 404,
    },
    ['POST ' + project + path + '/:configId/versions']: {
      permission: edit,
      at: inProject(() => path + '/' + randomUUID() + '/versions'),
      body: () => ({}),
      refusedWith: 400,
    },
  };
}

/** Every route the API has. A new route fails the test until it is listed here with its row. */
const routes: Record<string, Access> = {
  'GET /api/projects/:projectId/dashboard': {
    permission: 'experiment.view',
  },
  'GET /api/projects/:projectId/trials/:trialId/files': {
    permission: 'experiment.view',
  },
  'GET /api/projects/:projectId/trial-comparison': {
    permission: 'experiment.view',
    at: inProject((p) => 'trial-comparison?left=' + p.trialId + '&right=' + p.trialId),
    refusedWith: 400,
  },
  'GET /api/projects/:projectId/low-signal-tasks': {
    permission: 'experiment.view',
  },
  'GET /api/projects/:projectId/experiments/:experimentId/low-signal-tasks': {
    permission: 'experiment.view',
  },
  'GET /api/projects/:projectId/experiments/:experimentId/tasks/:taskVersionId/trial-pair': {
    permission: 'experiment.view',
    at: inProject(
      (p) =>
        'experiments/' +
        p.experimentId +
        '/tasks/' +
        p.taskVersionId +
        '/trial-pair?configVersionId=' +
        p.configVersionId,
    ),
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/oracle-reviews': {
    permission: 'answer.view',
  },
  'GET /api/projects/:projectId/oracle-reviews/:versionId': {
    permission: 'answer.view',
    at: inProject(() => 'oracle-reviews/' + randomUUID()),
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/oracle-reviews/:versionId': {
    permission: 'answer.view',
    body: () => ({}),
    refusedWith: 400,
  },
  'GET /api/projects/:projectId/tasks/:taskId/reviewers': {
    permission: 'review.assign',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/task-versions/:versionId/reviews': {
    permission: 'task.edit',
    body: () => ({}),
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/reviews': {
    permission: 'rubric.view',
  },
  'GET /api/projects/:projectId/reviews/:reviewId': {
    permission: 'rubric.view',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/reviews/:reviewId/withdraw': {
    permission: 'task.edit',
    missingTarget: true,
    refusedWith: 404,
  },
  'PUT /api/projects/:projectId/reviews/:reviewId/reviewer': {
    permission: 'review.assign',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/reviews/:reviewId/decline': {
    permission: 'task.review',
    missingTarget: true,
    refusedWith: 404,
  },
  'PUT /api/projects/:projectId/reviews/:reviewId/answers/:check': {
    permission: 'task.review',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/reviews/:reviewId/links': {
    permission: 'task.review',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/reviews/:reviewId/findings': {
    permission: 'task.review',
    missingTarget: true,
    refusedWith: 404,
  },
  'PUT /api/projects/:projectId/reviews/:reviewId/findings/:findingId': {
    permission: 'task.review',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/reviews/:reviewId/finish': {
    permission: 'task.review',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/reviews/:reviewId/messages': {
    permission: 'rubric.view',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/reviews/:reviewId/findings/:findingId/dismiss': {
    permission: 'task.edit',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/reviews/:reviewId/findings/:findingId/apply': {
    permission: 'task.edit',
    also: 'answer.view',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/reviews/:reviewId/answers/:check/apply': {
    permission: 'task.edit',
    also: 'answer.view',
    missingTarget: true,
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/review-policy': {
    permission: 'project.view',
  },
  'PUT /api/projects/:projectId/review-policy': {
    permission: 'policy.edit',
    body: () => ({ startingMode: 'ai_and_human', incompleteReview: 'block' }),
  },
  'GET /api/projects/:projectId/tasks/:taskId/test-replies': {
    permission: 'rubric.edit',
  },
  'POST /api/projects/:projectId/tasks/:taskId/test-replies': {
    permission: 'rubric.edit',
    body: () => ({}),
    refusedWith: 400,
  },
  'POST /api/projects/:projectId/task-versions/:versionId/rubric-tests/estimate': {
    permission: 'rubric.edit',
    body: () => ({}),
    refusedWith: 400,
  },
  'POST /api/projects/:projectId/task-versions/:versionId/rubric-tests': {
    permission: 'rubric.edit',
    body: () => ({}),
    refusedWith: 400,
  },
  'GET /api/projects/:projectId/task-versions/:versionId/rubric-tests': {
    permission: 'rubric.edit',
  },
  'POST /api/projects/:projectId/task-versions/:versionId/pilot-trials/estimate': {
    permission: 'rubric.edit',
    body: () => ({}),
    refusedWith: 400,
  },
  'POST /api/projects/:projectId/task-versions/:versionId/pilot-trials': {
    permission: 'rubric.edit',
    body: () => ({}),
    refusedWith: 400,
  },
  'POST /api/projects/:projectId/drafts/:draftId/save': {
    permission: 'project.view',
    refusedWith: 400,
    body: () => ({}),
  },
  'GET /api/projects/:projectId/drafts/:draftId/review': {
    permission: 'project.view',
    refusedWith: 404,
  },
  'DELETE /api/projects/:projectId/drafts/:draftId': {
    permission: 'project.view',
    refusedWith: 404,
    body: () => ({}),
  },
  'PUT /api/projects/:projectId/drafts/:draftId': {
    permission: 'project.view',
    refusedWith: 404,
    body: () => ({}),
  },
  'GET /api/projects/:projectId/drafts/:draftId': {
    permission: 'project.view',
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/drafts': {
    permission: 'project.view',
    refusedWith: 400,
    body: () => ({}),
  },
  'GET /api/projects/:projectId/drafts': {
    permission: 'project.view',
  },
  'GET /api/projects/:projectId/trail': {
    permission: 'project.view',
  },
  'GET /api/projects/:projectId/versions/compare': {
    permission: 'project.view',
    at: inProject(
      (p) => 'versions/compare?kind=task&a=' + p.taskVersionId + '&b=' + p.taskVersionId,
    ),
  },
  'POST /api/v1/deployments/:deploymentId/chat': 'key',
  'GET /api/v1/deployments/:deploymentId/sessions/:session/files/*path': 'key',
  'GET /api/projects/:projectId/chat-options': {
    permission: 'chat.use',
  },
  'POST /api/projects/:projectId/chat-options': {
    permission: 'chat.use',
    refusedWith: 400,
    body: () => ({}),
  },
  'GET /api/projects/:projectId/chats': { permission: 'chat.use' },
  'POST /api/projects/:projectId/chats': {
    permission: 'chat.use',
    refusedWith: 400,
    body: () => ({}),
  },
  'GET /api/projects/:projectId/chats/:chatId': {
    permission: 'chat.use',
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/chats/:chatId/messages': {
    permission: 'chat.use',
    refusedWith: 400,
    body: () => ({}),
  },
  'POST /api/projects/:projectId/chats/:chatId/end': {
    permission: 'chat.use',
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/chats/:chatId/sessions': {
    permission: 'chat.use',
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/chats/:chatId/progress': {
    permission: 'chat.use',
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/chats/:chatId/replies/:replyId/details': {
    permission: 'chat.details',
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/deployments': {
    permission: 'deployment.view',
  },
  'POST /api/projects/:projectId/deployments/preview': {
    permission: 'config.live',
    body: () => ({}),
    refusedWith: 400,
  },
  'POST /api/projects/:projectId/deployments': {
    permission: 'config.live',
    body: ({ channel }) => ({
      name: randomUUID(),
      channel: 'chat',
      ...channel,
      enabled: false,
      confirmed: true,
    }),
  },
  'PUT /api/projects/:projectId/deployments/:deploymentId': {
    permission: 'config.live',
    at: inProject(() => 'deployments/' + randomUUID()),
    body: () => ({ enabled: false, confirmed: true }),
    refusedWith: 404,
  },
  'PUT /api/projects/:projectId/deployments/:deploymentId/limits': {
    permission: 'api.manage',
    at: inProject(() => 'deployments/' + randomUUID() + '/limits'),
    body: () => ({ callsPerMinute: 1, dailySpendUsd: 2, confirmed: true }),
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/deployments/:deploymentId/api-keys': {
    permission: 'api.manage',
    at: inProject(() => `deployments/${randomUUID()}/api-keys`),
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/deployments/:deploymentId/api-keys': {
    permission: 'api.manage',
    at: inProject(() => `deployments/${randomUUID()}/api-keys`),
    refusedWith: 400,
    body: () => ({}),
  },
  'DELETE /api/projects/:projectId/deployments/:deploymentId/api-keys/:keyId': {
    permission: 'api.manage',
    at: inProject(() => `deployments/${randomUUID()}/api-keys/:keyId`),
    refusedWith: 404,
  },

  'GET /api/sign-up': 'open',
  'POST /api/sign-up': 'open',
  'POST /api/email-confirmation/send': 'open',
  'POST /api/email-confirmation/use': 'open',
  'POST /api/password-reset': 'open',
  'POST /api/invitation/read': 'open',
  'POST /api/invitation/use': 'open',
  'GET /api/account': 'any account',
  'PATCH /api/account': 'any account',
  'POST /api/account/email': 'any account',
  'POST /api/account/password': 'any account',
  'GET /api/access-contacts': 'any account',
  'POST /api/access-requests': 'any account',
  'GET /api/account-settings': { permission: 'signup.configure' },
  'PUT /api/account-settings': { permission: 'signup.configure', body: () => ({}) },
  'GET /api/mail-server': { permission: 'email.configure' },
  'PUT /api/mail-server': { permission: 'email.configure', refusedWith: 400 },
  'POST /api/mail-server/test': { permission: 'email.configure', refusedWith: 400 },
  'GET /api/emails': { permission: 'email.configure' },
  'POST /api/emails/:id/send-again': { permission: 'email.configure', refusedWith: 409 },
  'GET /api/accounts': { permission: 'user.manage' },
  'PUT /api/accounts/:accountId/admin': {
    permission: 'user.manage',
    body: () => ({ admin: false }),
    refusedWith: 404,
  },
  'GET /api/accounts/:accountId/owned': { permission: 'user.manage', refusedWith: 404 },
  'POST /api/accounts/:accountId/decline': { permission: 'user.manage', refusedWith: 404 },
  'POST /api/accounts/:accountId/activate': { permission: 'user.manage', refusedWith: 404 },
  'POST /api/accounts/:accountId/deactivate': { permission: 'user.manage', refusedWith: 404 },
  'POST /api/accounts/:accountId/hand-over': { permission: 'user.manage', refusedWith: 400 },
  'GET /api/invitations': { permission: 'user.manage' },
  'POST /api/invitations': { permission: 'user.manage', refusedWith: 400 },
  'POST /api/invitations/:id/send-again': { permission: 'user.manage', refusedWith: 404 },
  'DELETE /api/invitations/:id': { permission: 'user.manage', refusedWith: 404 },
  'PUT /api/projects/:projectId/people/:accountId': {
    permission: 'user.manage',
    at: inProject(() => 'people/missing'),
    body: () => ({ roles: [] }),
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/people': { permission: 'user.view' },
  'GET /api/projects/:projectId/share-recipients': {
    permission: 'email.send',
    at: inProject(({ taskVersionId }) => 'share-recipients?type=task&id=' + taskVersionId),
  },
  'POST /api/projects/:projectId/shares': {
    permission: 'email.send',
    body: ({ taskVersionId }) => ({
      type: 'task',
      id: taskVersionId,
      toAccountId: adminId,
      message: 'Look here',
    }),
  },
  'GET /api/projects/:projectId/shares/:id': {
    permission: 'email.send',
    at: inProject(() => 'shares/missing'),
    refusedWith: 404,
  },
  'GET /api/health': 'open',
  'POST /api/session': 'open',
  'POST /api/password-link/read': 'open',
  'POST /api/password-link/use': 'open',
  'DELETE /api/session': 'sign out',
  'GET /api/mcp/operations': { permission: 'project.view' },
  'POST /api/projects/:projectId/task-versions/:versionId/oracle-grade': {
    permission: 'rubric.view',
    refusedWith: 400,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/oracle-scores': {
    permission: 'score.regrade',
    refusedWith: 400,
  },
  'GET /api/projects/:projectId/experiments/:experimentId/oracle-scores/:scoreId': {
    permission: 'score.regrade',
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/experiments/:experimentId/oracle-scores/:scoreId/:assessmentId': {
    permission: 'score.regrade',
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/oracle-scores/:scoreId/:assessmentId': {
    permission: 'score.regrade',
    refusedWith: 400,
  },
  'GET /api/session': { permission: 'project.view' },
  'GET /api/projects': 'any account',
  'POST /api/projects': { permission: 'project.manage', body: ({ id }) => ({ name: 'New ' + id }) },
  'DELETE /api/projects/:projectId': {
    permission: 'item.delete',
    missingTarget: true,
    refusedWith: 404,
  },
  'PUT /api/projects/:projectId': {
    permission: 'project.manage',
    body: ({ id }) => ({ name: id === engineersProject.id ? 'Sample project' : 'Other project' }),
  },
  'POST /api/projects/:projectId/archive': {
    permission: 'project.manage',
  },
  'POST /api/projects/:projectId/restore': {
    permission: 'project.manage',
  },
  'GET /api/projects/:projectId': {
    permission: 'project.view',
  },
  'POST /api/projects/:projectId/resolve-config': {
    permission: 'config.view',
    body: () => ({}),
    refusedWith: 400,
  },
  ...componentRoutes('model'),
  ...componentRoutes('harness'),
  'GET /api/harness-builds': { permission: 'adapter.view' },
  'POST /api/harness-builds/:id/install': { permission: 'adapter.manage', refusedWith: 404 },
  'POST /api/harness-builds/:id/remove': { permission: 'adapter.manage', refusedWith: 404 },
  'GET /api/adapters': { permission: 'adapter.view' },
  'GET /api/calibration-replies/candidates': { permission: 'model.assign' },
  'GET /api/calibration-replies/replies': { permission: 'model.assign' },
  'POST /api/calibration-replies/replies': {
    permission: 'model.assign',
    body: (p) => ({ trialId: p.trialId, knownBad: false }),
    refusedWith: 404,
  },
  'PUT /api/calibration-replies/replies/:id/marks': {
    permission: 'model.assign',
    at: (p: Project) => '/api/calibration-replies/replies/' + p.trialId + '/marks',
    body: () => [{ id: '1', met: true, note: 'Read' }],
    refusedWith: 404,
  },
  'POST /api/calibration-replies/replies/:id/finish': {
    permission: 'model.assign',
    at: (p: Project) => '/api/calibration-replies/replies/' + p.trialId + '/finish',
    refusedWith: 404,
  },
  'GET /api/calibration-replies': { permission: 'model.assign' },
  'PUT /api/calibration-replies/:number/labels': {
    permission: 'model.assign',
    body: () =>
      Array.from({ length: 5 }, (_, i) => ({ id: String(i + 1), met: false, note: 'Access test' })),
  },
  'GET /api/judges': { permission: 'model.view' },
  'GET /api/judges/:modelEntryId': {
    permission: 'model.view',
  },
  'POST /api/judges/:modelEntryId/calibrations': {
    permission: 'model.assign',
    body: (p: Project) => ({ projectId: p.id }),
    refusedWith: 409,
  },
  'POST /api/judges/:modelEntryId/calibrations/estimate': {
    permission: 'model.assign',
  },
  'POST /api/projects/:projectId/rubric-tries': {
    permission: 'rubric.edit',
    body: (p) => ({ versionId: p.taskVersionId, reply: '42' }),
    refusedWith: 400,
  },
  'GET /api/projects/:projectId/experiments/:experimentId/score-versions': {
    permission: 'experiment.view',
  },
  'POST /api/projects/:projectId/experiments/:experimentId/score-versions/estimate': {
    permission: 'score.regrade',
    body: () => ({}),
    refusedWith: 409,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/score-versions': {
    permission: 'score.regrade',
    body: () => ({ reason }),
    refusedWith: 409,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/score-versions/:number/official': {
    permission: 'score.regrade',
    refusedWith: 404,
  },
  'GET /api/config-options': { permission: 'adapter.view', refusedWith: 400 },
  'GET /api/capability-entries': { permission: 'adapter.view' },
  'GET /api/capability-entries/:kind/:name/versions': {
    permission: 'adapter.view',
    refusedWith: 400,
  },
  'POST /api/capability-entries/:kind/:name/versions': {
    permission: 'adapter.manage',
    refusedWith: 400,
    body: () => ({}),
  },
  'GET /api/proxy-link': { permission: 'proxy.configure' },
  'PUT /api/proxy-link': { permission: 'proxy.configure', refusedWith: 400, body: () => ({}) },
  'POST /api/proxy-link/test': { permission: 'proxy.configure', body: () => ({}) },
  'GET /api/model-assignments': { permission: 'model.view' },
  'PUT /api/model-assignments/:job': {
    permission: 'model.assign',
    refusedWith: 400,
    body: () => ({}),
  },
  'POST /api/model-entries': { permission: 'model.manage', refusedWith: 400, body: () => ({}) },
  'POST /api/model-entries/sync': {
    refusedWith: 502,
    permission: 'model.manage',
    body: () => ({}),
  },
  'GET /api/model-entries/:id': { permission: 'model.view', refusedWith: 404 },
  'GET /api/model-entries/:id/estimate': { permission: 'model.view', refusedWith: 400 },
  'GET /api/model-entries/:id/versions': { permission: 'model.view', refusedWith: 404 },
  'GET /api/model-entries/:id/template': { permission: 'model.manage', refusedWith: 404 },
  'POST /api/model-entries/:id/disable': {
    permission: 'model.manage',
    refusedWith: 404,
    body: () => ({}),
  },
  'POST /api/model-entries/:id/approve': {
    permission: 'model.manage',
    refusedWith: 404,
    body: () => ({}),
  },
  'POST /api/model-entries/:id/web-drafts': {
    permission: 'model.manage',
    refusedWith: 400,
    body: () => ({}),
  },
  'POST /api/model-entries/:id/versions': {
    permission: 'model.manage',
    refusedWith: 400,
    body: () => ({}),
  },
  'POST /api/model-entries/:id/restore': {
    permission: 'model.manage',
    refusedWith: 400,
    body: () => ({}),
  },
  'GET /api/model-entries': { permission: 'model.view' },
  'GET /api/model-assignments/families-under-test': { permission: 'model.view' },
  'GET /api/projects/:projectId/skill-versions': {
    permission: 'config.view',
  },
  'GET /api/projects/:projectId/seed-memory-versions': {
    permission: 'config.view',
  },
  'GET /api/projects/:projectId/skills': {
    permission: 'config.view',
  },
  'GET /api/projects/:projectId/skills/:id': {
    permission: 'config.view',
    at: inProject(({ skillId }) => 'skills/' + skillId),
  },
  'POST /api/projects/:projectId/skills': {
    permission: 'profile.edit',
    body: () => ({ files, reason }),
  },
  'POST /api/projects/:projectId/skills/:id/versions': {
    permission: 'profile.edit',
    at: inProject(({ skillId }) => 'skills/' + skillId + '/versions'),
    body: () => ({ files, reason }),
  },
  'GET /api/projects/:projectId/seed-memories': {
    permission: 'config.view',
  },
  'GET /api/projects/:projectId/seed-memories/:id': {
    permission: 'config.view',
    at: inProject(({ seedMemoryId }) => 'seed-memories/' + seedMemoryId),
  },
  'POST /api/projects/:projectId/seed-memories': {
    permission: 'profile.edit',
    body: () => ({ name: 'Test', text: 'Hours', reason }),
  },
  'POST /api/projects/:projectId/seed-memories/:id/versions': {
    permission: 'profile.edit',
    at: inProject(({ seedMemoryId }) => 'seed-memories/' + seedMemoryId + '/versions'),
    body: () => ({ text: 'Times', reason }),
  },
  'GET /api/projects/:projectId/task-imports/workbook': {
    permission: 'task.edit',
    also: 'answer.view',
    at: inProject((p) => `task-imports/workbook?taskSetId=${p.id}`),
  },
  'POST /api/projects/:projectId/skills/:id/copy': {
    also: 'profile.edit',
    permission: 'config.view',
    at: inProject(({ skillId }) => 'skills/' + skillId + '/copy'),
    body: ({ id }) => ({ projectId: id }),
  },
  'POST /api/projects/:projectId/seed-memories/:id/copy': {
    also: 'profile.edit',
    permission: 'config.view',
    at: inProject(({ seedMemoryId }) => 'seed-memories/' + seedMemoryId + '/copy'),
    body: ({ id }) => ({ projectId: id }),
  },
  'POST /api/projects/:projectId/tasks': {
    permission: 'task.edit',
    body: (p) => ({
      taskSetId: p.id,
      key: 'ACCESS-' + randomUUID().toUpperCase(),
      name: 'Access',
      tags: { focus: 'A', measures: 'control' },
    }),
  },
  'PATCH /api/projects/:projectId/tasks/:taskId': {
    permission: 'task.edit',
    body: () => ({}),
  },
  'POST /api/projects/:projectId/task-versions/:versionId/copy': {
    permission: 'task.edit',
    also: 'answer.view',
    body: (p) => ({ projectId: p.id, taskSetId: randomUUID() }),
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/tasks/:taskId/draft': {
    permission: 'task.edit',
    also: 'answer.view',
    body: (p) => ({ fromVersionId: p.taskVersionId }),
  },
  'GET /api/projects/:projectId/tasks/:taskId/draft': {
    permission: 'task.edit',
    also: 'answer.view',
  },
  'PUT /api/projects/:projectId/tasks/:taskId/draft': {
    permission: 'task.edit',
    body: () => ({}),
  },
  'GET /api/projects/:projectId/tasks/:taskId/versions': {
    permission: 'task.view',
  },
  'POST /api/projects/:projectId/tasks/:taskId/versions': {
    permission: 'task.edit',
    body: () => ({}),
    refusedWith: 400,
  },
  'DELETE /api/projects/:projectId/tasks/:taskId/draft': {
    permission: 'task.edit',
  },
  'GET /api/projects/:projectId/task-versions/:versionId/validation': {
    permission: 'task.view',
  },
  'GET /api/projects/:projectId/task-versions/:versionId/oracle-validation': {
    permission: 'task.edit',
    also: 'answer.view',
  },
  'POST /api/projects/:projectId/task-versions/:versionId/oracle-validation': {
    permission: 'task.edit',
    also: 'answer.view',
    refusedWith: 400,
  },
  'POST /api/projects/:projectId/task-versions/:versionId/validation': {
    permission: 'task.edit',
  },
  // Allowed callers reach the single-session refusal without starting a pilot.
  'POST /api/projects/:projectId/task-versions/:versionId/validation/memory-required/estimate': {
    permission: 'task.edit',
    body: ({ channel }) => channel,
    refusedWith: 409,
  },
  'POST /api/projects/:projectId/task-versions/:versionId/validation/memory-required': {
    permission: 'task.edit',
    body: ({ channel }) => ({ ...channel, estimateId: 'stale' }),
    refusedWith: 409,
  },
  'POST /api/projects/:projectId/task-versions/:versionId/ready': {
    permission: 'task.edit',
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/task-sets': {
    permission: 'task.view',
  },
  'POST /api/projects/:projectId/task-sets': {
    permission: 'task.edit',
    body: () => ({ name: randomUUID() }),
  },
  'PUT /api/projects/:projectId/task-sets/:setId/tasks': {
    permission: 'task.edit',
    body: () => ({ taskIds: [] }),
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/task-sets/:setId/changes': {
    permission: 'task.view',
  },
  'GET /api/projects/:projectId/task-sets/:setId/versions': {
    permission: 'task.view',
  },
  'POST /api/projects/:projectId/task-sets/:setId/versions': {
    permission: 'task.publish',
    body: () => ({ note: 'Access' }),
  },
  'POST /api/projects/:projectId/task-imports': {
    permission: 'task.edit',
    at: inProject((p) => `task-imports?taskSetId=${p.id}`),
    refusedWith: 422,
  },
  'GET /api/projects/:projectId/tasks': {
    permission: 'task.view',
  },
  'GET /api/projects/:projectId/task-versions': {
    permission: 'task.view',
  },
  'GET /api/projects/:projectId/task-versions/:versionId': {
    permission: 'task.view',
  },
  'POST /api/projects/:projectId/trials': {
    permission: 'experiment.run',
    body: ({ channel, taskVersionId }) => ({ ...channel, taskVersionId }),
  },
  'PUT /api/projects/:projectId/trials/:trialId/category': {
    permission: 'trial.label',
    body: () => ({ category: 'loop' }),
    refusedWith: 409,
  },
  'POST /api/projects/:projectId/trials/:trialId/suggestions/:id/reject': {
    permission: 'trial.label',
    at: inProject((p) => 'trials/' + p.trialId + '/suggestions/abc/reject'),
    refusedWith: 409,
    body: () => ({ reason: 'Different' }),
  },
  'POST /api/projects/:projectId/trials/:trialId/suggestions/:id/accept': {
    permission: 'trial.label',
    also: 'trial.diagnose',
    at: inProject((p) => 'trials/' + p.trialId + '/suggestions/abc/accept'),
    refusedWith: 409,
    body: () => ({ note: 'Evidence' }),
  },
  'GET /api/projects/:projectId/trials/:trialId/suggestions': {
    permission: 'experiment.view',
    refusedWith: 409,
  },
  'POST /api/projects/:projectId/trials/:trialId/diagnoses': {
    permission: 'trial.diagnose',
    body: () => ({ cause: 'model', note: 'Evidence' }),
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/oracle-failures': {
    permission: 'trial.diagnose',
  },
  'GET /api/projects/:projectId/trials/:trialId/oracle-failure': {
    permission: 'trial.diagnose',
    refusedWith: 409,
  },
  'POST /api/projects/:projectId/trials/:trialId/oracle-diagnoses': {
    permission: 'trial.diagnose',
    body: () => ({ cause: 'model', note: 'Evidence' }),
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/experiments/:experimentId/failures': {
    permission: 'experiment.view',
  },
  'POST /api/projects/:projectId/trials/:trialId/cross-checks/estimate': {
    permission: 'experiment.run',
    body: ({ channel }) => ({ pairs: [channel] }),
    refusedWith: 409,
  },
  'POST /api/projects/:projectId/trials/:trialId/cross-checks': {
    permission: 'experiment.run',
    body: ({ channel }) => ({
      pairs: [channel],
      hypothesis: 'Try again',
    }),
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/trials/:trialId/cross-checks/:crossCheckId': {
    permission: 'experiment.view',
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/trials/:trialId': {
    permission: 'experiment.view',
  },
  'GET /api/projects/:projectId/trials/:trialId/progress': {
    permission: 'experiment.view',
  },
  'GET /api/experiment-limits': { permission: 'experiment.run' },
  'GET /api/experiment-limits/token-budget': { permission: 'config.edit' },
  'GET /api/experiment-limits/versions': { permission: 'limits.configure' },
  'POST /api/experiment-limits': {
    permission: 'limits.configure',
    body: () => ({
      minutesPerTrial: 20,
      tokensPerTrial: 400_000,
      concurrentTrials: 6,
      processors: 2,
      memoryGb: 4,
      diskGb: 10,
      addresses: [],
    }),
  },
  'GET /api/projects/:projectId/runs': {
    permission: 'experiment.view',
    at: inProject(({ experimentId }) => `runs?config-version=${experimentId}`),
  },
  'GET /api/projects/:projectId/runs/compare': {
    permission: 'experiment.view',
    at: inProject(({ experimentId }) => `runs/compare?a=${experimentId}&b=${experimentId}`),
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/runs/:runId': {
    permission: 'experiment.view',
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/experiments/:experimentId/export': {
    permission: 'result.export',
    at: inProject(({ experimentId }) => `experiments/${experimentId}/export?format=json`),
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/experiments/:experimentId/report/versions/:number': {
    permission: 'experiment.view',
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/report/versions/:number/decisions': {
    permission: 'report.decide',
    body: () => ({ decision: 'keep', reason: 'Use it' }),
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/report/publish': {
    permission: 'report.edit',
    refusedWith: 409,
  },
  'PUT /api/projects/:projectId/experiments/:experimentId/report': {
    permission: 'report.edit',
    body: () => ({ recommendation: '', conclusion: '', notes: '', chosenTrialIds: [] }),
  },
  'GET /api/projects/:projectId/experiments/:experimentId/report': {
    permission: 'experiment.view',
    at: inProject(({ taskId }) => `experiments/${taskId}/report`),
    refusedWith: 404,
  },
  'GET /api/projects/:projectId/experiments': {
    permission: 'experiment.view',
  },
  'POST /api/projects/:projectId/experiments': {
    permission: 'experiment.run',
    body: () => ({ name: 'Made by a test' }),
  },
  'GET /api/projects/:projectId/experiments/:experimentId': {
    permission: 'experiment.view',
  },
  'GET /api/projects/:projectId/experiments/:experimentId/config-versions': {
    permission: 'experiment.view',
  },
  // The owner may save a draft without config or report editing grants.
  'PUT /api/projects/:projectId/experiments/:experimentId': {
    also: 'report.edit',
    permission: 'experiment.run',
    body: () => ({ name: 'Saved by a test', plan: emptyPlan }),
  },
  'GET /api/projects/:projectId/experiments/:experimentId/repeat-preview': {
    also: 'experiment.run',
    permission: 'experiment.view',
    refusedWith: 409,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/repeats': {
    also: 'experiment.run',
    permission: 'experiment.view',
    refusedWith: 409,
  },
  // Both viewing and running are required for copies.
  'GET /api/projects/:projectId/experiments/:experimentId/copy-preview': {
    also: 'experiment.run',
    permission: 'experiment.view',
  },
  'POST /api/projects/:projectId/experiments/:experimentId/copies': {
    also: 'experiment.run',
    permission: 'experiment.view',
  },
  // Starting a draft also checks ownership. The draft is empty, so
  // nobody can start it.
  'POST /api/projects/:projectId/experiments/:experimentId/start': {
    also: 'experiment.control',
    permission: 'experiment.run',
    refusedWith: 409,
  },
  // The draft has not started, so there is nothing to control. control-experiment.test.ts tries them on
  // one that has.
  ...Object.fromEntries(
    ['POST pause', 'POST resume', 'POST cancel', 'PUT concurrent-trials', 'PUT spending-cap'].map(
      (control) => {
        const [method = '', name = ''] = control.split(' ');
        return [
          `${method} /api/projects/:projectId/experiments/:experimentId/${name}`,
          {
            permission: 'experiment.control',
            body: () =>
              name === 'spending-cap' ? { unit: 'tokens', amount: 100 } : { concurrentTrials: 2 },
            refusedWith: 409,
          },
        ];
      },
    ),
  ),
  'GET /api/projects/:projectId/experiments/:experimentId/run-events': {
    permission: 'experiment.view',
  },
  'GET /api/projects/:projectId/experiments/:experimentId/trials': {
    permission: 'experiment.view',
  },
  'GET /api/projects/:projectId/experiments/:experimentId/results': {
    permission: 'experiment.view',
  },
  'GET /api/projects/:projectId/experiments/:experimentId/results/spend': {
    permission: 'experiment.view',
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/experiments/:experimentId/results/tasks': {
    permission: 'experiment.view',
    refusedWith: 409,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/results/save-configs': {
    permission: 'experiment.view',
    also: 'config.edit',
    body: ({ configVersionId }) => ({ configVersionId, modelName: 'Reuse settings', reason }),
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/experiments/:experimentId/results/exploratory': {
    permission: 'experiment.view',
    at: inProject(
      ({ experimentId, configVersionId }) =>
        `experiments/${experimentId}/results/exploratory?baselineId=${configVersionId}&configVersionId=${configVersionId}`,
    ),
    refusedWith: 409,
  },
  // A draft has none.
  'GET /api/projects/:projectId/experiments/:experimentId/statistical-calibration': {
    permission: 'experiment.view',
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/experiments/:experimentId/validity': {
    permission: 'experiment.view',
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/sample-size': {
    permission: 'experiment.run',
    at: inProject(() => {
      const passRates = 'baselinePassRate=0.2&expectedPassRate=0.8';
      return `sample-size?${passRates}&trials=5&mainTasks=12&comparedConfigs=1`;
    }),
  },
  'GET /api/roles': { permission: 'user.view' },
  'POST /api/roles': { permission: 'role.edit', body: () => ({}), refusedWith: 400 },
  'PUT /api/roles/:roleId': { permission: 'role.edit', body: () => ({}), refusedWith: 400 },
  'DELETE /api/roles/:roleId': { permission: 'role.edit', refusedWith: 409 },
  'GET /api/account/emails': 'any account',
  'PUT /api/account/emails': 'any account',
  'GET /api/setup': { permission: 'status.view' },
  'GET /api/activity': { permission: 'activity.view' },
  'GET /api/projects/:projectId/items': {
    permission: 'item.archive',
    at: inProject(() => 'items?show=archived'),
  },
  'GET /api/projects/:projectId/library/:kind/:versionId/usage': {
    permission: 'config.view',
    at: inProject(
      ({ channel }) => 'library/model-configs/' + channel.modelConfigVersionId + '/usage',
    ),
  },
  'GET /api/projects/:projectId/library/:kind/archived': {
    permission: 'config.view',
    at: inProject(() => 'library/model-configs/archived'),
  },
  'PUT /api/projects/:projectId/items/:kind/:itemId/name': {
    permission: 'project.view',
    missingTarget: true,
    refusedWith: 404,
  },
  'PUT /api/projects/:projectId/items/:kind/:itemId/availability': {
    permission: 'item.archive',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/items/:kind/:itemId/archive': {
    permission: 'item.archive',
    missingTarget: true,
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/items/:kind/:itemId/restore': {
    permission: 'item.archive',
    missingTarget: true,
    refusedWith: 404,
  },
  'DELETE /api/projects/:projectId/items/:kind/:itemId': {
    permission: 'item.delete',
    missingTarget: true,
    refusedWith: 404,
  },

  'GET /api/projects/:projectId/budget': {
    permission: 'experiment.view',
  },
  'PUT /api/projects/:projectId/budget': {
    permission: 'budget.manage',
    body: () => ({ amountUsd: null }),
  },
  'GET /api/projects/:projectId/defaults': {
    permission: 'project.view',
  },
  'PUT /api/projects/:projectId/defaults': {
    permission: 'project.manage',
    body: () => ({}),
    refusedWith: 400,
  },
  'GET /api/projects/:projectId/saved-setups': {
    permission: 'experiment.run',
  },
  'POST /api/projects/:projectId/saved-setups': {
    permission: 'experiment.run',
    body: ({ experimentId }) => ({ experimentId, name: randomUUID() }),
  },
  'DELETE /api/projects/:projectId/saved-setups/:setupId': {
    permission: 'experiment.run',
    at: inProject(() => 'saved-setups/' + randomUUID()),
    refusedWith: 404,
  },
  'GET /api/model-entries/:id/capability-tests/estimate': {
    permission: 'model.manage',
    at: (p: Project) => '/api/model-entries/' + p.modelEntryId + '/capability-tests/estimate',
  },
  'GET /api/model-entries/:id/capability-tests': {
    permission: 'model.manage',
    at: (p: Project) => '/api/model-entries/' + p.modelEntryId + '/capability-tests',
  },
  'POST /api/model-entries/:id/capability-tests': {
    permission: 'model.manage',
    at: (p: Project) => '/api/model-entries/' + p.modelEntryId + '/capability-tests',
    body: () => ({}),
    refusedWith: 400,
  },
  'POST /api/capability-tests/:testId/approve': {
    permission: 'model.manage',
    at: () => '/api/capability-tests/' + randomUUID() + '/approve',
    body: () => ({ settings: ['tool_calls'] }),
    refusedWith: 404,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/matrix': {
    permission: 'experiment.run',
    body: () => ({}),
    refusedWith: 400,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/matrix/preview': {
    permission: 'experiment.run',
    body: () => ({}),
    refusedWith: 400,
  },
  'POST /api/projects/:projectId/experiments/:experimentId/follow-up': {
    permission: 'experiment.run',
    body: () => ({ gapPoints: 10 }),
    refusedWith: 409,
  },
  'GET /api/projects/:projectId/experiments/:experimentId/progress': {
    permission: 'experiment.view',
  },
  'GET /api/projects/:projectId/experiments/:experimentId/progress/stream': {
    permission: 'experiment.view',
  },
  'GET /api/status': { permission: 'status.view' },
};

/** Routes for rules that no real route uses yet. */
@Controller('probe')
class ProbeController {
  @Get('unnamed')
  unnamed(): object {
    return {};
  }

  @Get('own/:projectId/:ownerId')
  @Needs('item.archive', ({ projectId = '', ownerId = '' }) => ({ projectId, ownerId }))
  own(): object {
    return {};
  }

  @Get('not-own/:projectId/:ownerId')
  @Needs('task.review', ({ projectId = '', ownerId = '' }) => ({ projectId, ownerId }))
  notOwn(): object {
    return {};
  }
}

const sessionAnswer = z.object({
  account: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  roles: z.array(z.string()),
  permissions: z.record(z.string(), z.string()),
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      permissions: z.record(z.string(), z.string()),
    }),
  ),
});

let api: StartedApi;
let grading: RunningService;
let probe: { app: NestExpressApplication; origin: string };
let admin: Visitor;
let adminId: string;
const projectRoles = ['engineer', 'author', 'reviewer', 'decision_maker'] as const;
const visitors = new Map<string, Visitor>();
function member(role: string) {
  const visitor = visitors.get(role);
  if (!visitor) throw new Error(role);
  return visitor;
}
let engineer: Visitor;
let secondEngineer: Visitor;
let noRole: Visitor;
let engineersProject: Project;
let otherProject: Project;

beforeAll(async () => {
  grading = await startGradingService();
  api = await startApi({ TEST_ACCOUNTS_PASSWORD: newPassword(), GRADING_URL: grading.url });
  probe = await api.platform.startApi({ controllers: [ProbeController] });

  ({ admin } = api);
  for (const role of projectRoles) visitors.set(role, await api.signIn(role.replace('_', '-')));
  engineer = member('engineer');
  secondEngineer = await api.signIn('second-engineer');
  noRole = await api.signIn('no-role');

  adminId = (await sessionOf(admin)).account.id;
  const engineers = (await sessionOf(engineer)).projects;
  expect(engineers).toHaveLength(1);
  engineersProject = await projectToCall(engineers[0]?.id ?? '', engineer);
  const others = (await sessionOf(admin)).projects.filter(({ id }) => id !== engineersProject.id);
  expect(others).toHaveLength(1);
  otherProject = await projectToCall(others[0]?.id ?? '', admin);
});

afterAll(async () => {
  await probe.app.close();
  await Promise.all([api.stop(), grading.stop()]);
});

/** Starts a trial and makes an experiment, so that there is one of each to read. */
async function projectToCall(id: string, owner: Visitor): Promise<Project> {
  const versions = await versionsToRun(admin, id);
  const first = async (kind: string) => {
    const items = z
      .array(z.object({ id: z.string(), name: z.string() }))
      .parse(await admin.read('GET', '/api/projects/' + id + '/' + kind));
    return (
      (kind === 'skills' ? items.find((item) => item.name === 'monthly-report') : items[0])?.id ??
      ''
    );
  };
  const make = async (kind: string, body: object) => {
    const made = await owner.read('POST', `/api/projects/${id}/${kind}`, body);
    return z.object({ id: z.string() }).parse(made).id;
  };
  const trialId = await make('trials', versions);
  const { config } = trialSchema.parse(
    await admin.read('GET', `/api/projects/${id}/trials/${trialId}`),
  );
  const { model, pair } = await channelPair(admin, '/api/projects/' + id, 'Channel permission');
  return {
    id,
    channel: pair,
    modelEntryId: model.modelEntryId,
    configVersionId: config.versionId,
    skillId: await first('skills'),
    seedMemoryId: await first('seed-memories'),
    taskVersionId: versions.taskVersionId,
    ...z
      .object({ taskId: z.string() })
      .parse(
        await admin.read('GET', `/api/projects/${id}/task-versions/${versions.taskVersionId}`),
      ),
    trialId,
    experimentId: await make('experiments', { name: 'To call' }),
  };
}

async function sessionOf(visitor: Visitor) {
  return sessionAnswer.parse(await visitor.ok(200, 'GET', '/api/session'));
}

/** The same person, calling the API that has the probe routes. */
function onProbe(visitor: Visitor): Visitor {
  const same = new Visitor(probe.origin);
  same.cookie = visitor.cookie;
  return same;
}

function granted(
  rows: Row[],
  role: 'admin' | (typeof projectRoles)[number],
): Record<string, string> {
  const held = rows.flatMap((row) => (row[role] ? [[row.permission, row[role]]] : []));
  return z.record(z.string(), z.string()).parse(Object.fromEntries(held));
}

test('an admin holds what every row of the sheet gives an Admin, on the whole platform', async () => {
  const session = await sessionOf(admin);

  expect(sheet).toHaveLength(46);
  expect(session.roles).toEqual(['admin']);
  expect(session.permissions).toEqual(granted(sheet, 'admin'));
});

test.each(projectRoles)('%s holds every grant in its scope', async (role) => {
  const session = await sessionOf(member(role));
  const everywhere = sheet.filter((row) => row.everywhere);
  const theirProjects = sheet.filter((row) => !row.everywhere);

  expect(session.roles).toEqual([role]);
  expect(session.permissions).toEqual(granted(everywhere, role));
  expect(session.projects.map(({ permissions }) => permissions)).toEqual([
    granted(theirProjects, role),
  ]);
});

test('a second engineer holds the same in the same project, as another person', async () => {
  const [first, second] = [await sessionOf(engineer), await sessionOf(secondEngineer)];

  expect(second).toEqual({ ...first, account: second.account });
  expect(second.account.id).not.toBe(first.account.id);
});

test('every route is listed with its row of the sheet', () => {
  expect(routesOf(api.app).sort()).toEqual(Object.keys(routes).sort());
});

test('the v1 prefix grants no API access to an unknown path', async () => {
  for (const who of [new Visitor(api.origin), noRole, admin, ...visitors.values()]) {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])
      await who.ok(404, method, '/api/v1/unmatched');
  }
});

test('every route allows and refuses each role as its row says', { timeout: 120_000 }, async () => {
  for (const [route, access] of Object.entries(routes)) {
    const [method = '', pattern = ''] = route.split(' ');
    const signedOut = new Visitor(api.origin);

    if (access === 'key') {
      for (const who of [signedOut, noRole, admin, ...visitors.values()]) {
        await who.ok(401, method, pattern);
      }
      continue;
    }
    if (access === 'open') {
      // These answer about what was sent, never about who sent it.
      for (const who of [signedOut, noRole, admin, ...visitors.values()]) {
        const { status } = await who.call(method, pattern, method === 'GET' ? undefined : {});
        expect([200, 400], route).toContain(status);
      }
      continue;
    }
    if (access === 'sign out') {
      await signedOut.ok(401, method, pattern);
      // Use independent sessions so the remaining rows still exercise signed-in callers.
      for (const role of ['admin', 'no_role', ...projectRoles]) {
        const who = new Visitor(api.origin);
        if (role === 'admin') await who.signIn(adminEmail, api.adminPassword);
        else who.cookie = (await api.signIn(role.replace('_', '-'))).cookie;
        const cookie = who.cookie;
        await who.ok(204, method, pattern);
        who.cookie = cookie;
        await who.ok(401, 'GET', '/api/account');
      }
      continue;
    }
    const call = async (visitor: Visitor, project: Project) => {
      if (access === 'any account') return visitor.call(method, pattern);
      return visitor.call(method, addressOf(route, access, project), access.body?.(project));
    };
    expect((await call(signedOut, engineersProject)).status, route).toBe(401);
    if (access === 'any account') {
      for (const who of [admin, noRole, ...visitors.values()]) {
        const { status } = await call(who, engineersProject);
        expect([200, 400], route).toContain(status);
      }
      if (route === 'GET /api/projects') {
        expect(await call(noRole, engineersProject)).toEqual({ status: 200, body: [] });
        expect((await call(engineer, engineersProject)).body).toMatchObject([
          { id: engineersProject.id },
        ]);
        expect((await call(admin, engineersProject)).status).toBe(200);
      }
      continue;
    }

    const row = sheet.find(({ permission }) => permission === access.permission);
    if (!row) throw new Error(`${route} names ${access.permission}, which is not on the sheet`);
    const refused = { status: 403, body: { permission: access.permission } };

    const expectAllowed = ({ status, body }: Answer) => {
      if (access.refusedWith) expect(status, route).toBe(access.refusedWith);
      else expect(status, `${route} answered ${JSON.stringify(body)}`).toBeLessThan(400);
    };

    expect(await call(noRole, engineersProject), route).toMatchObject(refused);
    for (const project of [engineersProject, otherProject]) {
      expect(row.admin, route).toBeDefined();
      expectAllowed(await call(admin, project));
    }
    for (const role of projectRoles) {
      const visitor = member(role);
      if (row[role] && !access.missingTarget) {
        if (access.also && !sheet.find((r) => r.permission === access.also)?.[role]) {
          expect(await call(visitor, engineersProject), route).toMatchObject({
            status: 403,
            body: { permission: access.also },
          });
        } else expectAllowed(await call(visitor, engineersProject));
        if (pattern.includes('/:projectId') && !row.everywhere)
          expect(await call(visitor, otherProject), route).toMatchObject(refused);
      } else expect(await call(visitor, engineersProject), route).toMatchObject(refused);
    }
  }
});

test('a second Engineer cannot write the hypothesis, start or control the owner’s experiment', async () => {
  for (const [route, access] of Object.entries(routes)) {
    if (typeof access !== 'object' || !route.includes('/experiments/:experimentId')) continue;
    const permission = access.permission === 'experiment.control' ? access.permission : access.also;
    if (permission !== 'experiment.control' && permission !== 'report.edit') continue;
    const [method = ''] = route.split(' ');
    expect(
      await secondEngineer.call(
        method,
        addressOf(route, access, engineersProject),
        access.body?.(engineersProject),
      ),
      route,
    ).toMatchObject({
      status: 403,
      body: { permission },
    });
  }
});

test('an Engineer may regrade only their own experiment even within one project', async () => {
  const root = '/api/projects/' + engineersProject.id + '/experiments';
  const other = z
    .object({ id: z.string() })
    .parse(await admin.read('POST', root, { name: 'Another owner' }));
  for (const suffix of ['/estimate', '', '/1/official']) {
    const post = (id: string) =>
      engineer.call('POST', root + '/' + id + '/score-versions' + suffix, { reason });
    // An owned draft reaches the handler. It has no results or score versions.
    expect((await post(engineersProject.experimentId)).status).toBe(
      suffix === '/1/official' ? 404 : 409,
    );
    expect(await post(other.id)).toMatchObject({
      status: 403,
      body: { permission: 'score.regrade' },
    });
  }
});

test('a project shows its name to those with a role in it', async () => {
  const address = `/api/projects/${engineersProject.id}`;

  expect((await engineer.call('GET', address)).body).toEqual({
    id: engineersProject.id,
    name: 'Sample project',
    archivedAt: null,
    archivedById: null,
  });
});

test.each(['not-an-id', '00000000-0000-7000-8000-000000000000'])(
  'a project that does not exist (%s) is refused like any other, and missing only for an admin',
  async (id) => {
    await engineer.ok(403, 'GET', `/api/projects/${id}`);
    await admin.ok(404, 'GET', `/api/projects/${id}`);
  },
);

test('an engineer sees the expected value of every check, as an admin does', async () => {
  const { id, taskVersionId } = engineersProject;
  const address = `/api/projects/${id}/task-versions/${taskVersionId}`;
  const seen = await engineer.call('GET', address);

  expect(seen.body).toMatchObject({ steps: [{ checks: [{ expected: String.raw`\b42\b` }] }] });
  for (const role of ['engineer', 'decision_maker']) {
    const task = await member(role).call('GET', address);
    expect(task.body).toMatchObject({ answersHidden: true });
    for (const key of ['answer', 'referenceSolution', 'examples'])
      expect(task.body).not.toHaveProperty(key);
  }
});

test("nothing of one project is reached through another project's address", async () => {
  const { id } = engineersProject;
  const { channel, taskVersionId, trialId } = otherProject;
  for (const path of [
    `model-config-versions/${channel.modelConfigVersionId}`,
    `harness-config-versions/${channel.harnessConfigVersionId}`,
    `task-versions/${taskVersionId}`,
    `trials/${trialId}`,
    `trials/${trialId}/progress`,
  ]) {
    await engineer.ok(404, 'GET', `/api/projects/${id}/${path}`);
  }
  const versions = { ...channel, taskVersionId };
  await engineer.ok(404, 'POST', `/api/projects/${id}/trials`, versions);
});

test('a route that names no permission is refused, even for an admin', async () => {
  await onProbe(admin).ok(403, 'GET', '/api/probe/unnamed');
  await onProbe(engineer).ok(403, 'GET', '/api/probe/unnamed');
});

test('Own opens only what the person created, in a project they have a role in', async () => {
  const me = (await sessionOf(engineer)).account.id;
  const someoneElse = (await sessionOf(admin)).account.id;
  const statusOf = async (visitor: Visitor, kind: string, project: Project, owner: string) =>
    (await onProbe(visitor).call('GET', `/api/probe/${kind}/${project.id}/${owner}`)).status;

  expect(await statusOf(engineer, 'own', engineersProject, me)).toBe(200);
  expect(await statusOf(engineer, 'own', engineersProject, someoneElse)).toBe(403);
  expect(await statusOf(engineer, 'own', otherProject, me)).toBe(403);
  expect(await statusOf(admin, 'own', otherProject, me)).toBe(200);
  const reviewer = member('reviewer');
  const editor = (await sessionOf(reviewer)).account.id;
  expect(await statusOf(reviewer, 'not-own', engineersProject, editor)).toBe(403);
  expect(await statusOf(reviewer, 'not-own', engineersProject, me)).toBe(200);
  // An Admin may review a task, but not their own.
  expect(await statusOf(admin, 'not-own', otherProject, me)).toBe(200);
  expect(await statusOf(admin, 'not-own', otherProject, someoneElse)).toBe(403);
});

test('a default start makes no test account and only the sample project', async () => {
  const plain = await Platform.start();
  const started = await plain.startApi();
  const log = await plain.setUp();
  const owner = new Visitor(started.origin);
  await usePasswordLink(owner, log, newPassword());

  expect(log).not.toContain('test.example');
  expect((await sessionOf(owner)).projects.map(({ name }) => name)).toEqual(['Sample project']);
  const other = await new Visitor(started.origin).signIn('engineer@test.example', newPassword());
  expect(other.status).toBe(401);
  await started.app.close();
  await plain.stop();
});

function readSheet(): Row[] {
  const prd = resolve(import.meta.dirname, '../../../docs/prd');
  const [sheet = ''] = readFileSync(resolve(prd, 'permissions.md'), 'utf8').split(
    '| Additional rules',
  );
  const overrides = readFileSync(resolve(prd, 'decisions-after-lock.md'), 'utf8');
  const table = [sheet, overrides].join('\n');
  const grants: Record<string, Grant> = { Yes: 'yes', Own: 'own', 'Not own': 'not-own' };
  return table.split('\n').flatMap((line) => {
    const [
      ,
      ,
      permission = '',
      ,
      applies,
      admin = '',
      engineer = '',
      author = '',
      reviewer = '',
      decision = '',
    ] = line.split('|').map((cell) => cell.trim());
    if (!/^[a-z]+\.[a-z]+$/.test(permission)) return [];
    // The override retires the two standalone Agent permissions.
    if (permission === 'agent.edit' || permission === 'agent.view') return [];
    const everywhere = applies === 'Everywhere';
    return [
      {
        permission,
        everywhere,
        admin: grants[admin],
        engineer: grants[engineer],
        author: grants[author],
        reviewer: grants[reviewer],
        decision_maker: grants[decision],
      },
    ];
  });
}

const expressRouter = z.object({
  stack: z.array(
    z.object({
      route: z.object({ path: z.string(), methods: z.record(z.string(), z.boolean()) }).optional(),
    }),
  ),
});

/** What the running API really serves, asked of its router rather than of our own code. */
function routesOf(api: NestExpressApplication): string[] {
  // Express gives its router as a function that carries the stack.
  const { stack } = api.getHttpAdapter().getInstance().router;
  return expressRouter
    .parse({ stack })
    .stack.flatMap(({ route }) =>
      route
        ? Object.keys(route.methods).map((method) => `${method.toUpperCase()} ${route.path}`)
        : [],
    );
}

test('private drafts, stale saves, independent hashes and hidden answers', async () => {
  const { id } = engineersProject;
  const base = `/api/projects/${id}`;
  const set = base + '/task-sets/' + id;
  const before = z
    .object({ blocked: z.array(z.guid()) })
    .parse(await admin.read('GET', set + '/changes'));
  const { body } = await admin.call('POST', base + '/tasks', {
    key: 'PRIVATE',
    name: 'Private',
    taskSetId: id,
    tags: { focus: 'Files', measures: 'control' },
  });
  const { taskId } = z.object({ taskId: z.string() }).parse(body);
  const path = base + '/tasks/' + taskId;
  const content = {
    prompt: 'Reply',
    checks: [
      { type: 'final_answer_equals', name: 'Result', expected: 'OK' },
      {
        type: 'unit_tests',
        name: 'Suite',
        command: 'pytest',
        test_files: [{ path: 'test.py', content: 'hidden' }],
      },
    ],
    answer: { finalAnswer: 'hidden', goodReplies: ['hidden'], badReplies: ['hidden'] },
    criteria: [{ id: 'one', text: 'Correct', passExample: 'hidden', failExample: 'hidden' }],
  };
  const put = async (data: object) => admin.call('PUT', path + '/draft', { steps: [data] });
  const save = async (basedOnVersionId: string | null, note = 'Reason') =>
    admin.call('POST', path + '/versions', { basedOnVersionId, note });
  await put({ reasoning: 'incomplete' });
  await engineer.ok(403, 'GET', path + '/draft');
  expect((await save(null, ' ')).status).toBe(400);
  for (const change of [
    { checks: [], criteria: [] },
    { scoring: { rule: 'weighted', passMark: 101, rubricWeight: 1 } },
    { scoring: { rule: 'weighted', passMark: 0, rubricWeight: 1 } },
    { checks: [content.checks[0], content.checks[0]] },
    { checks: [{ type: 'final_answer_matches', pattern: '(', name: 'Bad' }] },
  ]) {
    await put({ ...content, ...change });
    expect(await save(null)).toMatchObject({
      status: 422,
      body: { problems: [{ field: anyStringValue }] },
    });
  }
  await put(content);
  // Whoever has the draft sees what it holds, and nobody else sees that there is one.
  const listed = async (who: typeof admin) =>
    taskListSchema
      .parse(await who.read('GET', base + '/tasks'))
      .find((task) => task.taskId === taskId);
  expect(await listed(admin)).toMatchObject({
    versionId: '',
    sessionCount: 1,
    checkTypes: ['final_answer_equals', 'unit_tests'],
    graderTypes: ['final_answer_equals', 'unit_tests', 'rubric'],
  });
  expect(await listed(engineer)).toBeUndefined();
  const saved = z.object({
    versionId: z.string(),
    number: z.number(),
    partHashes: z.record(z.string(), z.string()),
  });
  const first = saved.parse((await save(null)).body);
  const address = base + '/task-versions/' + first.versionId;
  const publicVersion = await engineer.call('GET', address);
  expect(JSON.stringify(publicVersion.body)).not.toContain('hidden');
  expect(publicVersion.body).toMatchObject({
    answersHidden: true,
    steps: [{ checks: [{ expected: 'OK' }, { name: 'Suite' }] }],
  });
  const start = async () => admin.call('POST', path + '/draft', { fromVersionId: first.versionId });
  await start();
  await put({ ...content, reasoning: 'because' });
  const second = saved.parse((await save(first.versionId)).body);
  expect(second.number).toBe(2);
  expect(second.partHashes.reasoning).not.toBe(first.partHashes.reasoning);
  expect({ ...second.partHashes, reasoning: first.partHashes.reasoning }).toEqual(first.partHashes);
  expect((await admin.call('GET', address)).body).toMatchObject({
    ...first,
    steps: [{ reasoning: '' }],
  });
  expect(await start()).toMatchObject({ body: { content: { steps: [{ reasoning: '' }] } } });
  expect(await save(first.versionId)).toMatchObject({
    status: 409,
    body: { versionId: second.versionId },
  });
  expect((await save(second.versionId)).status).toBe(201);
  expect((await admin.call('GET', set + '/changes')).body).toMatchObject({
    blocked: [...before.blocked, taskId],
  });
  const changes = z
    .object({ taskVersionIds: z.array(z.guid()) })
    .parse(await admin.read('GET', set + '/changes'));
  expect(changes.taskVersionIds.length).toBeGreaterThan(0);
  expect(changes.taskVersionIds).not.toContain(first.versionId);
  expect(await admin.call('POST', set + '/versions', { note: 'Only ready tasks' })).toMatchObject({
    status: 201,
    body: { taskVersionIds: changes.taskVersionIds },
  });
  const empty = await admin.call('POST', base + '/task-sets', {
    name: 'Nothing ready',
  });
  const emptyId = z.object({ id: z.guid() }).parse(empty.body).id;
  await admin.ok(409, 'POST', base + '/task-sets/' + emptyId + '/versions', { note: 'Blocked' });
});
const anyStringValue: unknown = expect.any(String);

test('copying a task requires destination access and gives the author a separate private draft', async () => {
  const author = member('author');
  const { id, taskVersionId } = engineersProject;
  const base = '/api/projects/' + id;
  const copy = base + '/task-versions/' + taskVersionId + '/copy';
  const destination = '/api/projects/' + otherProject.id + '/task-sets';
  const before = await admin.call('GET', destination);
  expect(
    await author.call('POST', copy, { projectId: otherProject.id, taskSetId: otherProject.id }),
  ).toMatchObject({ status: 403, body: { permission: 'task.edit' } });
  expect(await admin.call('GET', destination)).toEqual(before);
  const { id: taskSetId } = z
    .object({ id: z.guid() })
    .parse(await author.read('POST', base + '/task-sets', { name: 'Private copies' }));
  const { taskId } = z
    .object({ taskId: z.guid() })
    .parse(await author.read('POST', copy, { projectId: id, taskSetId }));
  const list = base + '/tasks?taskSetId=' + taskSetId;
  expect((await author.call('GET', list)).body).toMatchObject([
    { taskId, ownerId: (await sessionOf(author)).account.id, hasMyDraft: true },
  ]);
  expect((await admin.call('GET', list)).body).toEqual([]);
  await admin.ok(404, 'GET', base + '/tasks/' + taskId + '/draft');
  const set = base + '/items/task_set/' + taskSetId;
  await author.ok(403, 'POST', set + '/archive');
  await author.ok(403, 'DELETE', set);
});

test('losing answer.view closes both ways to copy and read a task draft', async () => {
  const { id, taskId, taskVersionId } = engineersProject;
  const base = '/api/projects/' + id;
  const person = base + '/people/' + (await sessionOf(secondEngineer)).account.id;
  const direct = base + '/tasks/' + taskId + '/draft';
  const drafts = base + '/drafts';
  const from = { fromVersionId: taskVersionId };
  const role = z.object({ id: z.guid() }).parse(
    await admin.read('POST', '/api/roles', {
      name: 'Task metadata editor',
      grants: {
        'task.edit': 'yes',
        'task.view': 'yes',
        'answer.view': 'own',
        'experiment.view': 'yes',
      },
    }),
  );
  const assign = async (name: string) => {
    await admin.ok(204, 'PUT', person, { roles: [name] });
  };
  try {
    await assign('author');
    const saved = await secondEngineer.ok(201, 'POST', direct, from);
    const draft = z.object({ id: z.guid() }).parse(saved);
    await assign(role.id);
    const denied = { status: 403, body: { permission: 'answer.view' } };
    const version = await secondEngineer.call('GET', base + '/task-versions/' + taskVersionId);
    expect(version.body).toMatchObject({ answersHidden: true });
    expect(version.body).not.toHaveProperty('answer');
    expect(version.body).not.toHaveProperty('steps.0.answer');
    const trial = await secondEngineer.ok(200, 'GET', base + '/trials/' + engineersProject.trialId);
    expect(trial).not.toHaveProperty('grading.answer');
    expect(await secondEngineer.call('GET', direct)).toMatchObject(denied);
    expect(await secondEngineer.call('GET', drafts + '/' + draft.id)).toMatchObject(denied);
    expect((await secondEngineer.call('GET', drafts)).body).toEqual([]);
    expect(await secondEngineer.call('POST', direct, from)).toMatchObject(denied);
    expect(
      await secondEngineer.call('POST', base + '/task-versions/' + taskVersionId + '/copy', {
        projectId: id,
        taskSetId: id,
      }),
    ).toMatchObject(denied);
    expect(await secondEngineer.call('POST', drafts, { ...from, kind: 'task' })).toMatchObject(
      denied,
    );
  } finally {
    await assign('author');
    await secondEngineer.call('DELETE', direct);
    await assign('engineer');
    await admin.call('DELETE', '/api/roles/' + role.id);
  }
});

test('a custom role grants every permitted row, including only own and never self-review', async () => {
  const project = engineersProject.id;
  const who = (await sessionOf(secondEngineer)).account;
  const path = '/api/projects/' + project + '/people/' + who.id;
  const allowed = sheet.filter(
    (r) => !r.everywhere || ['model.view', 'adapter.view'].includes(r.permission),
  );
  const grants = Object.fromEntries(
    allowed.map(({ permission: p }) => [
      p,
      p === 'task.review' ? 'not-own' : p === 'item.archive' ? 'own' : 'yes',
    ]),
  );
  const name = 'Comparison lead';
  for (const row of sheet.filter((r) => !allowed.includes(r))) {
    await admin.ok(400, 'POST', '/api/roles', { name, grants: { [row.permission]: 'yes' } });
  }
  await admin.ok(400, 'POST', '/api/roles', { name, grants: { 'task.review': 'yes' } });
  await admin.ok(409, 'PUT', '/api/roles/admin', { name, grants });
  const { id } = z
    .object({ id: z.guid() })
    .parse(await admin.read('POST', '/api/roles', { name, grants }));
  await admin.ok(204, 'PUT', path, { roles: [id] });
  const session = await sessionOf(secondEngineer);
  expect({
    ...session.permissions,
    ...session.projects.find((p) => p.id === project)?.permissions,
  }).toEqual(grants);
  for (const [owner, own, review] of [
    [who.id, 200, 403],
    [adminId, 403, 200],
  ] as const) {
    await onProbe(secondEngineer).ok(own, 'GET', '/api/probe/own/' + project + '/' + owner);
    await onProbe(secondEngineer).ok(review, 'GET', '/api/probe/not-own/' + project + '/' + owner);
  }
  const deletions = async () =>
    activityPage.parse(
      await admin.read(
        'GET',
        '/api/activity?person=' + adminId + '&action=role_deleted&from=2020-01-01',
      ),
    ).entries;
  const before = await deletions();
  expect(await admin.call('DELETE', '/api/roles/' + id)).toMatchObject({
    status: 409,
    body: { inUseBy: [{ id: who.id, name: who.name }] },
  });
  expect(await deletions()).toEqual(before);
  await admin.call('PUT', path, { roles: ['engineer'] });
  await admin.ok(204, 'DELETE', '/api/roles/' + id);
  const after = await deletions();
  for (const entry of after) {
    expect(entry).toMatchObject({ accountId: adminId, action: 'role_deleted' });
  }
  expect(after).toMatchObject([
    { accountId: adminId, targetId: id, action: 'role_deleted', targetName: name },
    ...before,
  ]);
  const changes = activityPage.parse(
    await admin.read('GET', '/api/activity?signIns=no&person=' + adminId),
  );
  expect(changes.entries.map((entry) => entry.action)).toContain('role_deleted');
  expect(changes.entries.map((entry) => entry.action)).not.toContain('signed_in');
});

test('archive is reversible for each item and a dependent trial protects its versions', async () => {
  const p = engineersProject;
  const base = '/api/projects/' + p.id + '/';
  const items = base + 'items/';
  const created = await engineer.call('POST', base + 'experiments', { name: 'Keep this draft' });
  const draft = z.object({ id: z.guid() }).parse(created.body);
  for (const [kind, key, path, id] of [
    ['experiment', 'id', 'experiments', draft.id],
    ['task', 'taskId', 'tasks', p.taskId],
  ] as const) {
    const url = items + kind + '/' + id;
    if (kind !== 'experiment') {
      const ownerId: unknown = expect.any(String);
      expect((await admin.call('GET', base + path)).body).toEqual(
        containsRow({ [key]: id, ownerId }),
      );
    }
    const list = async () =>
      z
        .array(z.record(z.string(), z.unknown()))
        .parse(await admin.read('GET', base + path))
        .some((r) => r[key] === id);
    expect(await list()).toBe(true);
    await secondEngineer.ok(403, 'POST', url + '/archive');
    const user = kind === 'experiment' ? engineer : admin;
    await user.ok(201, 'POST', url + '/archive');
    expect(await list()).toBe(false);
    expect((await user.call('GET', base + 'items?show=archived')).body).toContainEqual(
      expect.objectContaining({ kind, id }),
    );
    if (kind === 'experiment') {
      const archivedAt: unknown = expect.any(String);
      expect((await user.call('GET', base + 'experiments/' + id)).body).toMatchObject({
        archivedAt,
      });
      await user.ok(409, 'POST', base + 'experiments/' + id + '/start', {});
    }
    await user.ok(201, 'POST', url + '/restore');
    expect(await list()).toBe(true);
    await engineer.ok(403, 'DELETE', url);
  }
  const trialName: unknown = expect.stringMatching(/, trial \d+ · /);
  expect(await admin.call('DELETE', items + 'task/' + p.taskId)).toMatchObject({
    status: 409,
    body: {
      dependents: containsRow({
        kind: 'trial',
        id: p.trialId,
        name: trialName,
        openAt: base.slice(4) + 'trials/' + p.trialId,
      }),
    },
  });
  expect((await admin.call('GET', base + 'items?show=unused')).body).toContainEqual(
    expect.objectContaining({ id: draft.id }),
  );
  await admin.ok(204, 'DELETE', items + 'experiment/' + draft.id);
  await admin.ok(404, 'GET', base + 'experiments/' + draft.id);
});

test('model and adapter usage only names configs in projects with config.view', async () => {
  const path =
    '/api/projects/' + otherProject.id + '/people/' + (await sessionOf(secondEngineer)).account.id;
  await admin.ok(204, 'PUT', path, { roles: ['reviewer'] });
  try {
    const use = z.object({ projectId: z.string() });
    const adapters = z.array(z.object({ builds: z.array(z.object({ usedBy: use.array() })) }));
    const model = z.object({ configs: use.array() });
    const detail = model.parse(
      await secondEngineer.read('GET', '/api/model-entries/' + engineersProject.modelEntryId),
    );
    const sections = adapters.parse(await secondEngineer.read('GET', '/api/adapters'));
    for (const rows of [detail.configs, sections.flatMap((s) => s.builds.flatMap((b) => b.usedBy))])
      expect(new Set(rows.map((r) => r.projectId))).toEqual(new Set([engineersProject.id]));
  } finally {
    await admin.call('PUT', path, { roles: [] });
  }
});

test('a key cannot grant reply details its creator cannot see', async () => {
  const root = '/api/projects/' + engineersProject.id;
  const account = (await sessionOf(secondEngineer)).account.id;
  const memberPath = root + '/people/' + account;
  const role = z.object({ id: z.guid() }).parse(
    await admin.read('POST', '/api/roles', {
      name: 'Key issuer',
      grants: { 'project.view': 'yes', 'api.manage': 'yes', 'experiment.view': 'yes' },
    }),
  );
  const api = await admin.call('POST', root + '/deployments', {
    name: 'Integration',
    channel: 'api',
    ...engineersProject.channel,
    enabled: false,
    confirmed: true,
  });
  const deployment = z.object({ id: z.guid() }).parse(api.body);
  const keys = root + '/deployments/' + deployment.id + '/api-keys';
  try {
    await admin.ok(204, 'PUT', memberPath, { roles: [role.id] });
    await secondEngineer.ok(403, 'GET', root + '/deployments');
    const dashboard = await secondEngineer.call('GET', root + '/dashboard');
    expect(dashboard).toMatchObject({ status: 200, body: { deployments: [] } });
    expect(JSON.stringify(dashboard.body)).not.toContain(deployment.id);
    const issue = (details: boolean) =>
      secondEngineer.call('POST', keys, { name: 'Integration', details });
    const denied = await issue(true);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ permission: 'chat.details' });
    const allowed = await issue(false);
    expect(allowed.status).toBe(201);
    const keyId = z.object({ id: z.guid() }).parse(allowed.body).id;
    await secondEngineer.ok(200, 'DELETE', keys + '/' + keyId);
  } finally {
    await admin.call('PUT', memberPath, { roles: ['engineer'] });
    await admin.call('DELETE', '/api/roles/' + role.id);
  }
});

test('publishing and archiving the same config cannot both succeed', async () => {
  const root = '/api/projects/' + engineersProject.id;
  const live = root + '/deployments';
  const { pair, model } = await channelPair(admin, root, 'Concurrent deployment');
  const item = root + '/items/model_config/' + model.configId;
  const [published, archived] = await Promise.all([
    admin.call('POST', live, {
      name: 'Concurrent publication',
      channel: 'chat',
      enabled: true,
      ...pair,
      confirmed: true,
    }),
    admin.call('POST', item + '/archive'),
  ]);
  if (published.status === 201) {
    expect(archived.status).toBe(409);
    expect((await admin.call('GET', live)).body).toContainEqual(
      expect.objectContaining({ enabled: true, ...pair }),
    );
  } else {
    expect(archived.status).toBe(201);
    expect([404, 409]).toContain(published.status);
  }
});
