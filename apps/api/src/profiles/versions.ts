import { ConflictException, NotFoundException } from '@nestjs/common';
import { contentHash } from '../content-hash.js';
import { isId } from '../is-id.js';

interface Version {
  id: string;
  number: number;
  note: string;
  savedById: string | null;
  startedFromId: string | null;
  contentHash: string;
  createdAt: Date;
}

export interface DraftOrigin {
  seenVersionId: string;
  basedOnVersionId: string;
}
export function versionFields<Author extends string | null>(
  content: object,
  note: string,
  savedById: Author,
  previous?: Version,
  origin?: DraftOrigin,
) {
  if (origin && previous?.id !== origin.seenVersionId)
    throw new ConflictException('A newer version was saved.');
  return {
    number: (previous?.number ?? 0) + 1,
    note,
    savedById,
    startedFromId: origin?.basedOnVersionId ?? previous?.id ?? null,
    contentHash: contentHash(content),
  };
}

export function describe(item: { id: string; name: string }, version: Version) {
  const { id, number, note, savedById, startedFromId, contentHash, createdAt } = version;
  return {
    id: item.id,
    name: item.name,
    versionId: id,
    number,
    note,
    savedById,
    startedFromId,
    contentHash,
    createdAt: createdAt.toISOString(),
  };
}

export function inProject(projectId: string, id: string) {
  if (!isId(id)) throw new NotFoundException();
  return { id, projectId };
}

export function detail<T extends { versionId: string }>(versions: T[]) {
  const [latest] = versions;
  if (!latest) throw new NotFoundException();
  return { ...latest, versions };
}

export const newest = { orderBy: { number: 'desc' }, take: 1 } as const;
export const byCreation = [{ createdAt: 'asc' }, { id: 'asc' }] satisfies {
  createdAt?: 'asc';
  id?: 'asc';
}[];

/** The trial records the choice, including No profile. Never resolve a config again. */
export const profileSelection = {
  select: { id: true, number: true, profile: { select: { name: true } } },
} as const;

export function recordedProfile(
  version: { id: string; number: number; profile: { name: string } } | null,
) {
  return version && { versionId: version.id, name: version.profile.name, number: version.number };
}
