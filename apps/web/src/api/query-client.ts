import { QueryClient } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { useUnsavedDrafts } from '../experiments/unsaved-drafts';

/** Everything the UI knows from the API. */
export const queryClient = new QueryClient();

/** What the person has entered and not saved, when it outlives one page. */
export const pinia = createPinia();

/** For when someone signs in or out, so that nothing of one person is shown to the next. */
export function forgetEverything(): void {
  queryClient.clear();
  useUnsavedDrafts(pinia).clear();
}
