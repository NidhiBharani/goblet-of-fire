import type { SessionAnswer } from '@goblet/api/account';
import type { Permission } from '@goblet/api/permissions';
import { ref } from 'vue';
import {
  createRouter,
  createWebHistory,
  type RouteLocationNormalized,
  type RouteLocationRaw,
} from 'vue-router';
import { holds, projectHome, readSession } from './access/session';
import { reasonOf, Refusal } from './api/call-api';

declare module 'vue-router' {
  interface RouteMeta {
    /**
     * Who may open the page. Left out, anyone with a role. `signed-out` is only for signing in,
     * and `no-role` only for the page that says so. A permission is looked for in the project the
     * address names, too.
     */
    opensTo?: 'signed-out' | 'no-role' | { permission: Permission };
    /** The page stands alone, without the sidebar. */
    bare?: true;
    /** The menu's screen that the page belongs to, where its address does not say so. */
    screen?: '/rubrics';
  }
}

/** How long to wait before each new attempt at the code of a page. */
const LOAD_AGAIN_MS = [250, 1000, 2500];

/** The code of a page is a file that a short break of the network can lose, so it is asked for again. */
function page<T>(load: () => Promise<T>): () => Promise<T> {
  return async () => {
    for (const wait of LOAD_AGAIN_MS) {
      try {
        return await load();
      } catch {
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
    return load();
  };
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // The guard sends everyone on from here.
    {
      path: '/',
      name: 'home',
      component: page(() => import('./access/PermissionRequiredPage.vue')),
    },
    {
      path: '/sign-in',
      name: 'sign-in',
      component: page(() => import('./access/SignInPage.vue')),
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/account',
      component: page(() => import('./access/AccountPage.vue')),
    },
    {
      path: '/projects/:projectId/people/activity',
      component: page(() => import('./people/ActivityPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'activity.view' } },
    },
    {
      path: '/projects/:projectId/people',
      component: page(() => import('./people/PeoplePage.vue')),
      props: true,
      meta: { opensTo: { permission: 'user.view' } },
    },
    {
      path: '/sign-up',
      component: page(() => import('./access/RequestPage.vue')),
      props: { kind: 'signup' },
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/forgot-password',
      component: page(() => import('./access/RequestPage.vue')),
      props: { kind: 'forgot' },
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/confirm-email/:token',
      component: page(() => import('./access/RequestPage.vue')),
      props: ({ params }) => ({ ...params, kind: 'confirm' }),
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/reset-password/:token',
      component: page(() => import('./access/SetPasswordPage.vue')),
      props: ({ params }) => ({ ...params, reset: true }),
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/invitation/:token',
      component: page(() => import('./access/SetPasswordPage.vue')),
      props: ({ params }) => ({ ...params, invited: true }),
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/start/:token',
      component: page(() => import('./access/SetPasswordPage.vue')),
      props: true,
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/access-pending',
      name: 'access-pending',
      component: page(() => import('./access/AccessPendingPage.vue')),
      meta: { opensTo: 'no-role', bare: true },
    },
    {
      path: '/permission-required',
      name: 'permission-required',
      component: page(() => import('./access/PermissionRequiredPage.vue')),
    },
    {
      path: '/adapters',
      component: page(() => import('./models/AdaptersPage.vue')),
      meta: { opensTo: { permission: 'adapter.view' } },
    },
    {
      path: '/judge-calibration',
      component: page(() => import('./tasks/JudgePage.vue')),
      meta: { opensTo: { permission: 'model.view' } },
    },
    {
      path: '/models/:id',
      props: true,
      component: page(() => import('./models/ModelEntryPage.vue')),
      meta: { opensTo: { permission: 'model.view' } },
    },
    {
      path: '/models',
      component: page(() => import('./models/ModelsPage.vue')),
      meta: { opensTo: { permission: 'model.view' } },
    },
    {
      path: '/setup',
      component: page(() => import('./status/StatusPage.vue')),
      meta: { opensTo: { permission: 'status.view' } },
    },
    {
      path: '/projects/:projectId/profiles',
      component: page(() => import('./profiles/ProfilesPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'config.view' } },
    },
    {
      path: '/projects/:projectId/playground',
      component: page(() => import('./chat/PlaygroundPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'chat.use' } },
    },
    {
      path: '/projects/:projectId/chats/:chatId',
      component: page(() => import('./chat/ChatRecord.vue')),
      props: true,
      meta: { opensTo: { permission: 'chat.use' } },
    },
    {
      path: '/projects/:projectId/chat',
      component: page(() => import('./chat/ChatPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'chat.use' } },
    },
    {
      path: '/projects/:projectId/chat-deployments',
      component: page(() => import('./chat/DeploymentsPage.vue')),
      props: (route) => ({ ...route.params, channel: 'chat' }),
      meta: { opensTo: { permission: 'deployment.view' } },
    },
    {
      path: '/projects/:projectId/api-deployments',
      component: page(() => import('./chat/DeploymentsPage.vue')),
      props: (route) => ({ ...route.params, channel: 'api' }),
      meta: { opensTo: { permission: 'deployment.view' } },
    },
    {
      path: '/projects/:projectId/deployments/:deploymentId/api',
      component: page(() => import('./chat/ApiPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'api.manage' } },
    },
    {
      path: '/projects/:projectId/agents/:agentId/api',
      component: page(() => import('./chat/ApiPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'api.manage' } },
    },
    {
      path: '/projects/:projectId/:kind(model-configs|harness-configs)',
      component: page(() => import('./configs/ConfigLibrary.vue')),
      props: true,
      meta: { opensTo: { permission: 'config.view' } },
    },
    {
      path: '/projects/:projectId/:kind(model-configs|harness-configs)/new',
      component: page(() => import('./configs/ConfigVersionPage.vue')),
      props: ({ params }) => ({ ...params, edit: true }),
      meta: { opensTo: { permission: 'config.edit' } },
    },
    {
      path: '/projects/:projectId/:kind(model-configs|harness-configs)/:configId/:versionId/edit',
      component: page(() => import('./configs/ConfigVersionPage.vue')),
      props: ({ params }) => ({ ...params, edit: true }),
      meta: { opensTo: { permission: 'config.edit' } },
    },
    {
      path: '/projects/:projectId/:kind(model-configs|harness-configs)/:configId/:versionId?',
      component: page(() => import('./configs/ConfigVersionPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'config.view' } },
    },
    {
      path: '/projects/:projectId/configs',
      component: page(() => import('./configs/ConfigsPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'config.view' } },
    },
    {
      path: '/projects/:projectId/configs/new',
      component: page(() => import('./configs/EditPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'config.edit' } },
    },
    {
      path: '/projects/:projectId/configs/:versionId/edit',
      component: page(() => import('./configs/EditPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'config.edit' } },
    },
    {
      path: '/projects/:projectId/configs/:versionId/versions',
      component: page(() => import('./configs/VersionsPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'config.view' } },
    },
    {
      path: '/projects/:projectId/configs/:versionId',
      name: 'config',
      component: page(() => import('./configs/ConfigPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'config.view' } },
    },
    {
      path: '/projects/:projectId/reviews',
      props: true,
      component: page(() => import('./reviews/ReviewsPage.vue')),
      meta: { opensTo: { permission: 'rubric.view' } },
    },
    {
      path: '/projects/:projectId/reviews/:reviewId',
      props: true,
      component: page(() => import('./reviews/ReviewPage.vue')),
      meta: { opensTo: { permission: 'rubric.view' } },
    },
    {
      path: '/projects/:projectId/rubrics',
      component: page(() => import('./tasks/TasksPage.vue')),
      props: ({ params }) => ({ ...params, rubrics: true }),
      meta: { opensTo: { permission: 'rubric.view' } },
    },
    {
      path: '/projects/:projectId/tasks',
      component: page(() => import('./tasks/TasksPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'task.view' } },
    },
    {
      path: '/projects/:projectId/tasks/:taskId/edit',
      component: page(() => import('./tasks/TaskEditor.vue')),
      props: true,
      meta: { opensTo: { permission: 'task.edit' } },
    },
    {
      path: '/projects/:projectId/tasks/:taskId/rubric',
      component: page(() => import('./tasks/TaskEditor.vue')),
      props: ({ params }) => ({ ...params, rubric: true }),
      meta: { opensTo: { permission: 'rubric.edit' }, screen: '/rubrics' },
    },
    {
      path: '/projects/:projectId/tasks/:taskId/versions',
      component: page(() => import('./tasks/TaskVersions.vue')),
      props: true,
      meta: { opensTo: { permission: 'task.view' } },
    },
    {
      path: '/projects/:projectId/tasks/:versionId',
      name: 'task',
      component: page(() => import('./tasks/TaskPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'task.view' } },
    },
    {
      path: '/projects/:projectId/runs',
      name: 'runs',
      props: true,
      component: page(() => import('./reports/RunsPage.vue')),
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/runs/:runId',
      name: 'run',
      props: true,
      component: page(() => import('./reports/RunsPage.vue')),
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/history',
      name: 'change-history',
      props: true,
      component: page(() => import('./reports/HistoryPage.vue')),
      meta: { opensTo: { permission: 'project.view' } },
    },
    {
      path: '/projects/:projectId/experiments',
      component: page(() => import('./experiments/ExperimentsPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId',
      name: 'experiment-plan',
      component: page(() => import('./experiments/PlanPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/settings',
      name: 'experiment-settings',
      component: page(() => import('./experiments/SettingsPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/run',
      name: 'experiment-run',
      component: page(() => import('./experiments/RunPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/failures',
      name: 'experiment-failures',
      component: page(() => import('./experiments/FailuresPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/trials',
      name: 'experiment-trials',
      component: page(() => import('./experiments/TrialsPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/results',
      name: 'experiment-results',
      component: page(() => import('./experiments/ResultsPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/dashboard',
      component: page(() => import('./reports/DashboardPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/report/versions/:number',
      redirect: ({ params, query }) => ({
        name: 'experiment-report',
        params: { projectId: params.projectId, experimentId: params.experimentId },
        query: { ...query, version: params.number },
      }),
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/report',
      name: 'experiment-report',
      component: page(() => import('./reports/ReportPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/validity',
      name: 'experiment-validity',
      component: page(() => import('./experiments/ValidityPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/trials/:trialId/cross-checks/:crossCheckId',
      name: 'cross-check',
      component: page(() => import('./trials/CrossCheckPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/trial-comparison',
      name: 'trial-comparison',
      component: page(() => import('./trials/ComparisonPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/trials/:trialId',
      name: 'trial',
      component: page(() => import('./trials/TrialPage.vue')),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/settings',
      component: page(() => import('./project-settings/ProjectSettingsPage.vue')),
      meta: { opensTo: { permission: 'limits.configure' } },
    },
    { path: '/:unknown(.*)*', redirect: '/' },
  ],
});

/** Why no page can be opened, when the platform cannot say who is signed in or send its code, and where to try again. */
export const unavailable = ref<{ reason: string; path?: string }>();

export function toSignIn(next: string): RouteLocationRaw {
  return { name: 'sign-in', query: next === '/' ? {} : { next } };
}

/** The first page a person sees: the platform's state for an admin, their project for the rest. */
function homeOf(session: SessionAnswer): RouteLocationRaw {
  if (holds(session, 'status.view')) return '/setup';
  const project =
    session.projects.find((p) => !p.demo && holds(session, 'experiment.view', p.id)) ??
    session.projects.find((p) => !p.demo);
  return project ? projectHome(session, project.id) : { name: 'permission-required' };
}

function projectIn({ params }: RouteLocationNormalized): string | undefined {
  return typeof params['projectId'] === 'string' ? params['projectId'] : undefined;
}

router.beforeEach(async (to) => {
  const { opensTo } = to.meta;
  if (opensTo === 'signed-out') return true;
  try {
    const session = await readSession();
    if (opensTo === 'no-role' || to.name === 'home') return homeOf(session);
    const archiveAccess =
      opensTo?.permission === 'limits.configure' &&
      session.projects.some((p) => p.id === projectIn(to) && p.permissions['item.archive']);
    if (opensTo && !archiveAccess && !holds(session, opensTo.permission, projectIn(to))) {
      return {
        name: 'permission-required',
        query: { permission: opensTo.permission, projectId: projectIn(to) },
      };
    }
    return true;
  } catch (error) {
    if (error instanceof Refusal && error.status === 401) {
      return toSignIn(to.redirectedFrom?.fullPath ?? to.fullPath);
    }
    if (error instanceof Refusal && error.status === 403) {
      return opensTo === 'no-role' || { name: 'access-pending' };
    }
    unavailable.value = { reason: reasonOf(error) };
    return false;
  }
});

// The guard answers its own failures, so what fails here is the code of the page. After an upgrade an
// open tab asks for files that are gone, and only loading the whole app again finds the new ones.
router.onError((_, to) => {
  unavailable.value = {
    reason: 'The page could not be loaded. The connection failed, or the platform was updated.',
    path: to.fullPath,
  };
});

router.afterEach((_to, _from, failure) => {
  if (!failure) unavailable.value = undefined;
});
