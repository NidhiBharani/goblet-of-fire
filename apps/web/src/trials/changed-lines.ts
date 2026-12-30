import { leftOut, maxPairs } from '../ui/word-changes';

/**
 * The lines of each text, by number from 0, that the other does not have in the same order. Nothing
 * is marked in texts that are too long to compare.
 */
export function changedLines(left: string, right: string): [Set<number>, Set<number>] {
  const [a, b] = [left.split('\n'), right.split('\n')];
  if (a.length * b.length > maxPairs) return [new Set(), new Set()];
  const [outA, outB] = leftOut(a, b);
  const numbers = (out: boolean[]) => new Set(out.flatMap((changed, i) => (changed ? i : [])));
  return [numbers(outA), numbers(outB)];
}
