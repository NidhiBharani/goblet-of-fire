/** A stored value as words inside a sentence: "on_from_seed" is "on from seed". */
export function plainWords(value: string): string {
  return value.replaceAll('_', ' ');
}

/** A stored value as words of its own, as in a table or a select: "own_and_profile" is "Own and profile". */
export function inWords(value: string): string {
  const words = plainWords(value);
  return words.charAt(0).toUpperCase() + words.slice(1);
}
