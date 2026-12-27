/** Where a value stands between two others, as a share of the width in per cent. Never outside it. */
export function scaleBetween(from: number, to: number): (value: number) => number {
  return (value) => Math.min(100, Math.max(0, (100 * (value - from)) / (to - from)));
}

export function percent(share: number): string {
  return `${String(share)}%`;
}
