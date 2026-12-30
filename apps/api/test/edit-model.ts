import { z } from 'zod';
import { modelSchema } from '../src/models/models.schema.js';
import type { Visitor } from './platform.js';

/** Lets a test save new versions of a model entry, and put its content back afterwards. */
export async function editModel(admin: Visitor, modelEntryId: string) {
  const path = '/api/model-entries/' + modelEntryId;
  const version = async () => modelSchema.parse(await admin.read('GET', path)).currentVersion;
  const original = await version();

  /** Saves the original content with these changes, and returns the id of the new version. */
  async function change(changes: Partial<typeof original.content>): Promise<string> {
    const saved = await admin.ok(201, 'POST', path + '/versions', {
      baseVersionId: (await version()).id,
      content: { ...original.content, ...changes },
      reason: 'For a test',
    });
    return z.object({ id: z.guid() }).parse(saved).id;
  }

  return { path, original, change, restore: () => change({}) };
}
