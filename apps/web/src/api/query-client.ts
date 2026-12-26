import { QueryClient } from '@tanstack/vue-query';

/** Everything the UI knows from the API. Signing out empties it. */
export const queryClient = new QueryClient();
