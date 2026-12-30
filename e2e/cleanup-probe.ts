import { type APIRequestContext } from '@playwright/test';
import { z } from 'zod';
import { answer, named, withId, withVersionId } from './answers.js';
import { leftBehind, query, publishedAddress } from './compose.js';

const configs = z.array(withVersionId.extend({ name: z.string() }));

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
  const signedIn = await request.post(url + '/session', { data: { email, password } });
  if (!signedIn.ok()) throw Error('Sign in failed (' + String(signedIn.status()) + ')');
  const { projects } = await answer(
    await request.get(url + '/session'),
    z.object({ projects: z.array(withId) }),
  );
  const [first] = projects;
  if (!first) throw Error('Missing project');
  const project = url + '/projects/' + first.id;
  const find = async (kind: string, name: string) =>
    named(await answer(await request.get(project + '/' + kind), configs), name).versionId;
  const { id } = await answer(
    await request.post(project + '/trials', {
      data: {
        taskVersionId: await find('tasks', task),
        modelConfigVersionId: await find('model-configs', 'House model'),
        harnessConfigVersionId: await find('harness-configs', 'House harness'),
      },
    }),
    withId,
  );
  return async () => {
    const { result } = await answer(
      await request.get(project + '/trials/' + id),
      z.object({ result: z.string().nullable() }),
    );
    if (!result) return ['Trial still running'];
    return leftBehind();
  };
}
