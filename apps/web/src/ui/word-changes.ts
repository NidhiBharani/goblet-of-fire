export interface Piece {
  text: string;
  changed: boolean;
}

/** More pairs than this are not worth comparing. */
export const maxPairs = 4_000_000;

/**
 * For each part of `a` and of `b`, whether the longest run of parts both have in order leaves it out.
 * Of texts that are too long to compare, everything is left out.
 */
export function leftOut(a: string[], b: string[]): [boolean[], boolean[]] {
  const outA = a.map(() => true);
  const outB = b.map(() => true);
  if (a.length * b.length > maxPairs) return [outA, outB];
  const width = b.length + 1;
  const common = new Uint32Array((a.length + 1) * width);
  const at = (i: number, j: number) => common[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i * width + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  for (let i = 0, j = 0; i < a.length && j < b.length;)
    if (a[i] === b[j]) {
      outA[i++] = false;
      outB[j++] = false;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  return [outA, outB];
}

/** `text` in pieces, with the words that `other` does not have marked. */
export function wordChanges(text: string, other: string): Piece[] {
  // Each word keeps the space after it, so the pieces together are the text again.
  const words = text.match(/^\s+|\S+\s*/g) ?? [];
  const mine = words.map((w) => w.trim());
  const theirs = (other.match(/^\s+|\S+\s*/g) ?? []).map((w) => w.trim());
  let start = 0;
  while (start < mine.length && start < theirs.length && mine[start] === theirs[start]) start++;
  let end = 0;
  while (
    end < mine.length - start &&
    end < theirs.length - start &&
    mine[mine.length - 1 - end] === theirs[theirs.length - 1 - end]
  )
    end++;
  const [out] = leftOut(
    mine.slice(start, mine.length - end),
    theirs.slice(start, theirs.length - end),
  );
  const pieces: Piece[] = [];
  words.forEach((word, i) => {
    const changed = out[i - start] ?? false;
    const last = pieces.at(-1);
    if (last?.changed === changed) last.text += word;
    else pieces.push({ text: word, changed });
  });
  return pieces;
}
