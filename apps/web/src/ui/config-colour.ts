const COLOURS = 6;

/** The colour of a config in one experiment: 0 is the baseline, the rest are in the plan's order. */
export function configColour(place: number): string {
  return place < COLOURS ? `var(--config-${String(place)})` : 'var(--config-rest)';
}
