import { type APIRequestContext } from '@playwright/test';
import { leftBehind, query, publishedAddress } from './compose.js';

function text(value: unknown, key: string) {
  if (value && typeof value === 'object') {
    for (const [field, item] of Object.entries(value))
      if (field === key && typeof item === 'string') return item;
  }
  throw Error('Missing ' + key);
}
function item(list: unknown, name: string) {
  if (!Array.isArray(list)) throw Error('Missing list');
  const entry: unknown = list.find((one: unknown) => text(one, 'name') === name);
  return entry;
}

// A cleanup check must include a real attempt, even when selected alone.
// Start one only when there is no evidence to inspect yet.
export async function cleanupProbe(
  request: APIRequestContext,
  email: string,
  password: string,
  task: string,
  prepare?: () => Promise<void>,
) {
  if (query('SELECT "id" FROM "Attempt" LIMIT 1').length) return leftBehind;
  await prepare?.();
  const url = publishedAddress() + '/api';
  const call = async (path: string, data?: object): Promise<unknown> => {
    const response = data
      ? await request.post(url + path, { data })
      : await request.get(url + path);
    if (!response.ok())
      throw Error('Cleanup setup failed at ' + path + ' (' + String(response.status()) + ')');
    return response.status() === 204 ? undefined : response.json();
  };
  await call('/session', { email, password });
  const session = await call('/session');
  if (
    !session ||
    typeof session !== 'object' ||
    !('projects' in session) ||
    !Array.isArray(session.projects)
  )
    throw Error('Missing projects');
  const project = '/projects/' + text(session.projects[0], 'id');
  const taskVersionId = text(item(await call(project + '/tasks'), task), 'versionId');
  const modelConfigVersionId = text(
    item(await call(project + '/model-configs'), 'House model'),
    'versionId',
  );
  const harnessConfigVersionId = text(
    item(await call(project + '/harness-configs'), 'House harness'),
    'versionId',
  );
  const id = text(
    await call(project + '/trials', {
      taskVersionId,
      modelConfigVersionId,
      harnessConfigVersionId,
    }),
    'id',
  );
  return async () => {
    const trial = await call(project + '/trials/' + id);
    if (!trial || typeof trial !== 'object' || !('result' in trial) || !trial.result)
      return ['Trial still running'];
    return leftBehind();
  };
}
