import { expect } from 'vitest';
import { z } from 'zod';
import { validationSchema } from '../src/tasks/task.schema.js';
import type { Visitor } from './platform.js';
import type { WholePlatform } from './whole-platform.js';

interface NewTask {
  key: string;
  /** The key, unless named. */
  name?: string;
  tags?: { focus: string; measures: string };
  /** The project's own, unless given. */
  reviewMode?: string | undefined;
}

/** Makes a task without a version in the project's own task set. `task` is its address. */
export async function createTask(author: Visitor, projectId: string, input: NewTask) {
  const tasks = `/api/projects/${projectId}/tasks`;
  const made = await author.ok(201, 'POST', tasks, {
    taskSetId: projectId,
    name: input.key,
    tags: { focus: 'Arithmetic', measures: 'control' },
    ...input,
  });
  const { taskId } = z.object({ taskId: z.guid() }).parse(made);
  return { taskId, task: `${tasks}/${taskId}` };
}

/** Saves this content as the next version of a task. `version` is its address. */
export async function saveVersion(
  author: Visitor,
  task: string,
  content: object,
  basedOnVersionId: string | null = null,
) {
  await author.ok(200, 'PUT', task + '/draft', content);
  const saved = await author.ok(201, 'POST', task + '/versions', {
    note: 'For a test',
    basedOnVersionId,
  });
  const { versionId } = z.object({ versionId: z.guid() }).parse(saved);
  const project = task.slice(0, task.lastIndexOf('/tasks/'));
  return { versionId, version: `${project}/task-versions/${versionId}` };
}

/** Validates the version at this address, and returns the validation once it has passed or failed. */
export async function validate(platform: WholePlatform, version: string) {
  await platform.admin.ok(201, 'POST', version + '/validation');
  return waitForValidation(platform, version);
}

export async function waitForValidation(platform: WholePlatform, version: string) {
  return platform.waitFor(`the validation of ${version} to end`, async () => {
    const validation = validationSchema
      .loose()
      .parse(await platform.admin.read('GET', version + '/validation'));
    return ['passed', 'failed'].includes(validation.state) ? validation : undefined;
  });
}

/** Validates the version at this address, which must pass, and marks it ready. */
export async function accept(platform: WholePlatform, version: string): Promise<void> {
  const { state, checks } = await validate(platform, version);
  expect(state, JSON.stringify(checks)).toBe('passed');
  await platform.admin.ok(201, 'POST', version + '/ready');
}
