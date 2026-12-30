import { itemAnswer, type ItemAnswer } from '@goblet/api/platform';
import { callApi } from '../api/call-api';
import { queryClient } from '../api/query-client';
import type { Library } from './library';

export type LibraryKind = Library | 'skills' | 'seed-memories';

/** The kind an item of a library has among all the items of a project. */
export const itemKinds = {
  'model-configs': 'model_config',
  'harness-configs': 'harness_config',
  skills: 'skill',
  'seed-memories': 'seed_memory',
} as const satisfies Record<LibraryKind, ItemAnswer['kind']>;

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

export function changeArchive(
  projectId: string,
  kind: ItemAnswer['kind'],
  id: string,
  action: 'archive' | 'restore',
) {
  return callApi('POST', `/projects/${projectId}/items/${kind}/${id}/${action}`, {
    answer: itemAnswer,
  });
}
