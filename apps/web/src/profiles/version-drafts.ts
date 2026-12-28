import type { ProfileAnswer, SkillAnswer } from '@goblet/api/profile';
import { z } from 'zod';
import { callApi, Refusal } from '../api/call-api';
import { queryClient } from '../api/query-client';

/** One part of a version, as a person reads it. */
export interface Part {
  name: string;
  text: string;
}

export function skillParts({ files }: Pick<SkillAnswer, 'files'>): Part[] {
  return files.map(({ path, content }) => ({ name: path, text: content }));
}

type ProfileContent = Pick<ProfileAnswer, 'instructions' | 'skills'> & {
  seedMemory: { text: string } | null;
};
export function profileParts({ instructions, seedMemory, skills }: ProfileContent): Part[] {
  return [
    { name: 'System instructions', text: instructions },
    { name: 'Seed memory', text: seedMemory?.text ?? '' },
    { name: 'Skills', text: skills.map((s) => `${s.name} v${String(s.number)}`).join('\n') },
  ];
}

/** Someone saved this version first, and the person has not seen it yet. */
export class SavedFirst extends Error {
  constructor(readonly versionId: string) {
    super('A newer version was saved.');
  }
}

type Kind = 'model_config' | 'harness_config' | 'profile' | 'skill' | 'seed_memory';
const draftSchema = z.object({ id: z.string() });
const reviewSchema = z.object({
  newer: z.object({ version: z.object({ versionId: z.string() }) }).nullable(),
});

/** The person's private draft of a thing, started from one of its versions. */
export async function openDraft(
  root: string,
  kind: Kind,
  fromVersionId: string,
  content: Record<string, unknown>,
) {
  const drafts = root + '/drafts';
  const { id } = await callApi('POST', drafts, {
    answer: draftSchema,
    body: { kind, fromVersionId },
  });
  const path = drafts + '/' + id;
  const put = (body: Record<string, unknown>) =>
    callApi('PUT', path, { answer: draftSchema, body });
  const readAgain = () => queryClient.invalidateQueries({ queryKey: ['answer', drafts] });
  await put(content);

  /** The newest version, which must be the one the draft started from or the one already seen. */
  async function newest(seenVersionId: string): Promise<string> {
    const { newer } = await callApi('GET', path + '/review', { answer: reviewSchema });
    const versionId = newer?.version.versionId ?? fromVersionId;
    if (newer && versionId !== seenVersionId) throw new SavedFirst(versionId);
    return versionId;
  }

  return {
    put,
    newest,
    readAgain,
    discard: () => callApi('DELETE', path, { answer: z.unknown() }),
    async save<T extends z.ZodType>(reason: string, seenVersionId: string, answer: T) {
      const newestId = await newest(seenVersionId);
      try {
        const body = { reason, seenVersionId: newestId };
        const saved = await callApi('POST', path + '/save', { answer, body });
        await readAgain();
        return saved;
      } catch (error) {
        // Someone saved between the look and the save.
        if (error instanceof Refusal && error.status === 409) await newest(newestId);
        throw error;
      }
    },
  };
}

/** Saves a version that has no private draft of its own on the page, and leaves no draft behind. */
export async function saveVersion<T extends z.ZodType>(
  root: string,
  kind: Kind,
  from: { versionId: string; seen: string },
  content: Record<string, unknown>,
  reason: string,
  answer: T,
) {
  const draft = await openDraft(root, kind, from.versionId, content);
  try {
    return await draft.save(reason, from.seen, answer);
  } catch (error) {
    await draft.discard().catch(() => undefined);
    throw error;
  }
}
