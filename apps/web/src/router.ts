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
  }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // The guard sends everyone on from here.
    {
      path: '/',
      name: 'home',
      component: () => import('./access/PermissionRequiredPage.vue'),
    },
    {
      path: '/sign-in',
      name: 'sign-in',
      component: () => import('./access/SignInPage.vue'),
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/account',
      component: () => import('./access/AccountPage.vue'),
    },
    {
      path: '/projects/:projectId/people/activity',
      component: () => import('./people/ActivityPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'activity.view' } },
    },
    {
      path: '/projects/:projectId/people',
      component: () => import('./people/PeoplePage.vue'),
      props: true,
      meta: { opensTo: { permission: 'user.view' } },
    },
    {
      path: '/sign-up',
      component: () => import('./access/RequestPage.vue'),
      props: { kind: 'signup' },
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/forgot-password',
      component: () => import('./access/RequestPage.vue'),
      props: { kind: 'forgot' },
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/confirm-email/:token',
      component: () => import('./access/RequestPage.vue'),
      props: ({ params }) => ({ ...params, kind: 'confirm' }),
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/reset-password/:token',
      component: () => import('./access/SetPasswordPage.vue'),
      props: ({ params }) => ({ ...params, reset: true }),
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/invitation/:token',
      component: () => import('./access/SetPasswordPage.vue'),
      props: ({ params }) => ({ ...params, invited: true }),
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/start/:token',
      component: () => import('./access/SetPasswordPage.vue'),
      props: true,
      meta: { opensTo: 'signed-out', bare: true },
    },
    {
      path: '/access-pending',
      name: 'access-pending',
      component: () => import('./access/AccessPendingPage.vue'),
      meta: { opensTo: 'no-role', bare: true },
    },
    {
      path: '/permission-required',
      name: 'permission-required',
      component: () => import('./access/PermissionRequiredPage.vue'),
    },
    {
      path: '/adapters',
      component: () => import('./models/AdaptersPage.vue'),
      meta: { opensTo: { permission: 'adapter.view' } },
    },
    {
      path: '/judge-calibration',
      component: () => import('./tasks/JudgePage.vue'),
      meta: { opensTo: { permission: 'model.view' } },
    },
    {
      path: '/models/:id',
      props: true,
      component: () => import('./models/ModelEntryPage.vue'),
      meta: { opensTo: { permission: 'model.view' } },
    },
    {
      path: '/models',
      component: () => import('./models/ModelsPage.vue'),
      meta: { opensTo: { permission: 'model.view' } },
    },
    {
      path: '/setup',
      component: () => import('./status/StatusPage.vue'),
      meta: { opensTo: { permission: 'status.view' } },
    },
    {
      path: '/projects/:projectId/profiles',
      component: () => import('./profiles/ProfilesPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'config.view' } },
    },
    {
      path: '/projects/:projectId/chats/:chatId',
      component: () => import('./chat/ChatRecord.vue'),
      props: true,
      meta: { opensTo: { permission: 'chat.use' } },
    },
    {
      path: '/projects/:projectId/chat',
      component: () => import('./chat/ChatPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'chat.use' } },
    },
    {
      path: '/projects/:projectId/api',
      component: () => import('./chat/LiveConfigsPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'agent.view' } },
    },
    {
      path: '/projects/:projectId/agents/:agentId/api',
      component: () => import('./chat/ApiPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'agent.view' } },
    },
    {
      path: '/projects/:projectId/configs',
      component: () => import('./configs/ConfigsPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'config.view' } },
    },
    {
      path: '/projects/:projectId/configs/new',
      component: () => import('./configs/EditPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'config.edit' } },
    },
    {
      path: '/projects/:projectId/configs/:versionId/edit',
      component: () => import('./configs/EditPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'config.edit' } },
    },
    {
      path: '/projects/:projectId/configs/:versionId/versions',
      component: () => import('./configs/VersionsPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'config.view' } },
    },
    {
      path: '/projects/:projectId/configs/:versionId',
      name: 'config',
      component: () => import('./configs/ConfigPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'config.view' } },
    },
    {
      path: '/projects/:projectId/reviews',
      props: true,
      component: () => import('./reviews/ReviewsPage.vue'),
      meta: { opensTo: { permission: 'rubric.view' } },
    },
    {
      path: '/projects/:projectId/reviews/:reviewId',
      props: true,
      component: () => import('./reviews/ReviewPage.vue'),
      meta: { opensTo: { permission: 'rubric.view' } },
    },
    {
      path: '/projects/:projectId/rubrics',
      component: () => import('./tasks/TasksPage.vue'),
      props: ({ params, query }) => ({
        ...params,
        rubrics: true,
        agentId: typeof query['agent'] === 'string' ? query['agent'] : undefined,
      }),
      meta: { opensTo: { permission: 'rubric.view' } },
    },
    {
      path: '/projects/:projectId/tasks',
      component: () => import('./tasks/TasksPage.vue'),
      props: ({ params, query }) => ({
        ...params,
        agentId: typeof query['agent'] === 'string' ? query['agent'] : undefined,
      }),
      meta: { opensTo: { permission: 'task.view' } },
    },
    {
      path: '/projects/:projectId/tasks/:taskId/edit',
      component: () => import('./tasks/TaskEditor.vue'),
      props: true,
      meta: { opensTo: { permission: 'task.edit' } },
    },
    {
      path: '/projects/:projectId/tasks/:taskId/rubric',
      component: () => import('./tasks/TaskEditor.vue'),
      props: ({ params }) => ({ ...params, rubric: true }),
      meta: { opensTo: { permission: 'rubric.edit' } },
    },
    {
      path: '/projects/:projectId/tasks/:taskId/versions',
      component: () => import('./tasks/TaskVersions.vue'),
      props: true,
      meta: { opensTo: { permission: 'task.view' } },
    },
    {
      path: '/projects/:projectId/tasks/:versionId',
      name: 'task',
      component: () => import('./tasks/TaskPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'task.view' } },
    },
    {
      path: '/projects/:projectId/runs',
      name: 'runs',
      props: true,
      component: () => import('./reports/RunsPage.vue'),
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/runs/:runId',
      name: 'run',
      props: true,
      component: () => import('./reports/RunsPage.vue'),
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/history',
      name: 'change-history',
      props: true,
      component: () => import('./reports/HistoryPage.vue'),
      meta: { opensTo: { permission: 'project.view' } },
    },
    {
      path: '/projects/:projectId/experiments',
      component: () => import('./experiments/ExperimentsPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId',
      name: 'experiment-plan',
      component: () => import('./experiments/PlanPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/settings',
      name: 'experiment-settings',
      component: () => import('./experiments/SettingsPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/run',
      name: 'experiment-run',
      component: () => import('./experiments/RunPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/failures',
      name: 'experiment-failures',
      component: () => import('./experiments/FailuresPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/trials',
      name: 'experiment-trials',
      component: () => import('./experiments/TrialsPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/results',
      name: 'experiment-results',
      component: () => import('./experiments/ResultsPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/dashboard',
      component: () => import('./reports/DashboardPage.vue'),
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
      component: () => import('./reports/ReportPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/experiments/:experimentId/validity',
      name: 'experiment-validity',
      component: () => import('./experiments/ValidityPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/trials/:trialId/cross-checks/:crossCheckId',
      name: 'cross-check',
      component: () => import('./trials/CrossCheckPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/trial-comparison',
      name: 'trial-comparison',
      component: () => import('./trials/ComparisonPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/trials/:trialId',
      name: 'trial',
      component: () => import('./trials/TrialPage.vue'),
      props: true,
      meta: { opensTo: { permission: 'experiment.view' } },
    },
    {
      path: '/projects/:projectId/settings',
      component: () => import('./project-settings/ProjectSettingsPage.vue'),
      meta: { opensTo: { permission: 'limits.configure' } },
    },
    { path: '/:unknown(.*)*', redirect: '/' },
  ],
});

/** Why no page can be opened, when the platform cannot say who is signed in. */
export const unavailable = ref<string>();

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
    unavailable.value = reasonOf(error);
    return false;
  }
});
