import type { PlatformPermission } from '@goblet/api/permissions';
import { ref } from 'vue';
import { createRouter, createWebHistory, type RouteLocationRaw } from 'vue-router';
import { readSession } from './access/session';
import { reasonOf, Refusal } from './api/call-api';

declare module 'vue-router' {
  interface RouteMeta {
    /**
     * Who may open the page. Left out, anyone with a role. `signed-out` is only for signing in,
     * and `no-role` only for the page that says so.
     */
    opensTo?: 'signed-out' | 'no-role' | { permission: PlatformPermission };
    /** The page stands alone, without the sidebar. */
    bare?: true;
  }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/setup' },
    {
      path: '/sign-in',
      name: 'sign-in',
      component: () => import('./access/SignInPage.vue'),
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
      path: '/setup',
      component: () => import('./status/StatusPage.vue'),
      meta: { opensTo: { permission: 'status.view' } },
    },
    { path: '/:unknown(.*)*', redirect: '/' },
  ],
});

/** Why no page can be opened, when the platform cannot say who is signed in. */
export const unavailable = ref<string>();

export function toSignIn(next: string): RouteLocationRaw {
  return { name: 'sign-in', query: next === '/' ? {} : { next } };
}

router.beforeEach(async (to) => {
  const { opensTo } = to.meta;
  if (opensTo === 'signed-out') return true;
  try {
    const { permissions } = await readSession();
    if (opensTo === 'no-role') return '/';
    if (opensTo && permissions[opensTo.permission] !== 'yes') {
      return { name: 'permission-required' };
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
