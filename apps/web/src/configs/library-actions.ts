import { z } from 'zod';
import { callApi } from '../api/call-api';
import { queryClient } from '../api/query-client';
import type { Library } from './library';

export type LibraryKind = Library | 'skills' | 'seed-memories';

export function isConfig(kind: LibraryKind): kind is Library {
  return kind === 'model-configs' || kind === 'harness-configs';
}

export function refreshProject(projectId: string) {
  return queryClient.invalidateQueries({
    predicate: ({ queryKey: [kind, address] }) =>
      kind === 'answer' &&
      typeof address === 'string' &&
      address.startsWith('/projects/' + projectId + '/'),
  });
}

export async function changeArchive(
  projectId: string,
  kind: LibraryKind,
  id: string,
  action: 'archive' | 'restore',
) {
  await callApi('POST', '/projects/' + projectId + '/' + kind + '/' + id + '/' + action, {
    answer: z.object({ id: z.guid(), archivedAt: z.iso.datetime().nullable() }),
  });
}
