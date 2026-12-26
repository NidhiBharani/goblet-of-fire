import {
  passwordLinkOwnerSchema,
  sessionSchema,
  type NewPassword,
  type PasswordLinkOwner,
  type SessionAnswer,
  type SignIn,
} from '@goblet/api/account';
import { queryOptions, useQuery } from '@tanstack/vue-query';
import type { Ref } from 'vue';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { queryClient } from '../api/query-client';

const nothing = z.undefined();

const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: () => callApi('GET', '/session', { answer: sessionSchema }),
  // It changes only when someone signs in or out here, or when the API refuses a call.
  staleTime: Infinity,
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
  return useQuery(sessionQuery).data;
}

export async function signIn(body: SignIn): Promise<void> {
  await callApi('POST', '/session', { body, answer: nothing });
  queryClient.clear();
}

export async function signOut(): Promise<void> {
  await callApi('DELETE', '/session', { answer: nothing });
  queryClient.clear();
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
  queryClient.clear();
}
