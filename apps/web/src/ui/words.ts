const harnesses: Record<string, string> = { hermes: 'Hermes', opencode: 'OpenCode', pi: 'Pi' };

/** A harness as people write it. The API knows it by the name of its adapter. */
export function harnessName(name: string): string {
  return harnesses[name] ?? name;
}

/** A harness with its version, as in "Hermes 1.1.1". */
export function harnessBuild({ name, version }: { name: string; version: string }): string {
  return `${harnessName(name)} ${version}`;
}

/** A value the API spells as `own_and_profile`, as "Own and profile". */
export function inWords(value: string): string {
  const words = value.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** One or more of a thing, as in "1 task" and "1,200 tasks". */
export function counted(count: number, noun: string): string {
  return `${count.toLocaleString('en')} ${noun}${count === 1 ? '' : 's'}`;
}
