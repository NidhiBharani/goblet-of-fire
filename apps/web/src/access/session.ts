import {
  passwordLinkOwnerSchema,
  sessionSchema,
  type NewPassword,
  type PasswordLinkOwner,
  type SessionAnswer,
  type SignIn,
} from '@goblet/api/account';
import type { Permission } from '@goblet/api/permissions';
import { queryOptions, useQuery } from '@tanstack/vue-query';
import { computed, ref, watch, type ComputedRef, type Ref } from 'vue';
import { useRoute } from 'vue-router';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { roles } from './answers';
import { forgetEverything, queryClient } from '../api/query-client';

const nothing = z.undefined();

const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: () => callApi('GET', '/session', { answer: sessionSchema }),
  // An admin may have changed access since the last navigation.
  staleTime: 0,
  gcTime: Infinity,
  retry: false,
  networkMode: 'always',
});

/** Who is signed in. Throws the API's refusal when nobody is, or when they have no role. */
export function readSession(): Promise<SessionAnswer> {
  return queryClient.query(sessionQuery);
}

/** The signed-in person, for a screen that is already open. */
export function useSession(): Ref<SessionAnswer | undefined> {
  return useQuery({ ...sessionQuery, staleTime: Infinity }).data;
}

/**
 * Whether the person holds a permission everywhere, or in the project. One marked Own holds only
 * for something of theirs, so it takes the owner too.
 */
export function holds(
  session: SessionAnswer | undefined,
  permission: Permission,
  projectId?: string,
  ownerId?: string,
): boolean {
  const project = session?.projects.find(({ id }) => id === projectId);
  if (project?.demo && !permission.endsWith('.view') && permission !== 'limits.configure')
    return false;
  const grants = [session?.permissions, project?.permissions].map((held) => held?.[permission]);
  return (
    grants.includes('yes') ||
    (ownerId !== undefined && grants.includes(ownerId === session?.account.id ? 'own' : 'not-own'))
  );
}

export function projectHome(session: SessionAnswer, id: string): string {
  if (holds(session, 'experiment.view', id) && !holds(session, 'status.view'))
    return `/projects/${id}/dashboard`;
  if (holds(session, 'config.view', id)) return `/projects/${id}/model-configs`;
  if (holds(session, 'task.view', id)) return `/projects/${id}/tasks`;
  if (holds(session, 'chat.use', id)) return `/projects/${id}/chat`;
  if (holds(session, 'deployment.view', id)) return `/projects/${id}/chat-deployments`;
  return '/permission-required';
}

/** The project the open page is about, or the person's first one. */
export function useProject(): ComputedRef<SessionAnswer['projects'][number] | undefined> {
  const route = useRoute();
  const session = useSession();
  // Keep the last project on platform pages such as Setup.
  const selected = ref<string>();
  watch(
    () => route.params['projectId'],
    (id) => {
      if (typeof id === 'string') selected.value = id;
    },
    { immediate: true },
  );
  return computed(() => {
    const projects = session.value?.projects ?? [];
    return (
      projects.find(({ id }) => id === selected.value) ??
      (route.params['projectId'] ? undefined : projects[0])
    );
  });
}

/** The roles of the person in words, those an admin made by their own names. */
export function roleNames(session: SessionAnswer | undefined): string | undefined {
  return session?.roles
    .map((name) => roles[name] ?? session.customRoleNames?.[name] ?? 'Custom role')
    .join(', ');
}

export async function signIn(body: SignIn): Promise<void> {
  await callApi('POST', '/session', { body, answer: nothing });
  forgetEverything();
}

export async function signOut(): Promise<void> {
  await callApi('DELETE', '/session', { answer: nothing });
  forgetEverything();
}

export function readPasswordLink(token: string): Promise<PasswordLinkOwner> {
  return callApi('POST', '/password-link/read', {
    body: { token },
    answer: passwordLinkOwnerSchema,
  });
}

/** Sets the password and signs in. */
export async function usePasswordLink(body: NewPassword): Promise<void> {
  await callApi('POST', '/password-link/use', { body, answer: nothing });
  forgetEverything();
}
