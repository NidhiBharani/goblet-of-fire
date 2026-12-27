/** Beyond this many pairs of lines the comparison would be slow, and nothing is marked. */
const MOST_PAIRS = 4_000_000;

/** The lines of each text, by number from 0, that the other does not have in the same order. */
export function changedLines(left: string, right: string): [Set<number>, Set<number>] {
  const [a, b] = [left.split('\n'), right.split('\n')];
  const changed: [Set<number>, Set<number>] = [new Set(), new Set()];
  if (left === right || a.length * b.length > MOST_PAIRS) return changed;
  // kept[i][j]: how many lines the rest of both texts, from i and from j, have in common.
  const width = b.length + 1;
  const kept = new Uint32Array((a.length + 1) * width);
  const at = (i: number, j: number) => kept[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      kept[i * width + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) [i, j] = [i + 1, j + 1];
    else if (j >= b.length || (i < a.length && at(i + 1, j) >= at(i, j + 1))) changed[0].add(i++);
    else changed[1].add(j++);
  }
  return changed;
}
