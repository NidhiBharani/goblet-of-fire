/** A flat tint of a colour, from hardly any at 0 to all of it at 1. */
export function shade(colour: string, share: number): string {
  const amount = Math.round(100 * Math.min(1, Math.max(0, share)));
  return `color-mix(in srgb, ${colour} ${String(amount)}%, var(--bg))`;
}
