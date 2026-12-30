export function attemptReason(reason: string) {
  return reason.startsWith('Docker refused:') ? 'Container failed to start.' : reason;
}

const harnesses: Record<string, string> = {
  hermes: 'Hermes Agent',
  opencode: 'OpenCode',
  pi: 'Pi',
};

/** A harness as people write it. The API knows it by the name of its adapter. */
export function harnessName(name: string): string {
  return harnesses[name] ?? name;
}

/** A harness with its version, as in "Hermes Agent 1.1.1". */
export function harnessBuild({ name, version }: { name: string; version: string }): string {
  return `${harnessName(name)} ${version}`;
}

/** The same from the one text a chat keeps, "hermes 1.1.1". */
export function harnessText(text: string): string {
  const [name = '', ...version] = text.split(' ');
  return [harnessName(name), ...version].join(' ');
}

/** A named version, as in "House model v4". */
export function configVersionName({ name, number }: { name: string; number: number }): string {
  return `${name} v${String(number)}`;
}

/** What a config is made of, in one line: "Hermes Agent 1.1.1 × mistral-5-nano × memory on". */
export function composition(harness: string, model: string, memoryMode: string): string {
  return `${harness} × ${model} × memory ${plainWords(memoryMode)}`;
}

/** The same of a saved version of a config. */
export function madeOfVersion(config: {
  harness: { name: string; version: string };
  model: string;
  settings: { memoryMode: string };
}): string {
  return composition(harnessBuild(config.harness), config.model, config.settings.memoryMode);
}

/** A stored value as words inside a sentence: "on_from_seed" is "on from seed". */
export function plainWords(value: string): string {
  return value.replaceAll('_', ' ');
}

/** A stored value as words of its own, as in a table or a select: "on_from_seed" is "On from seed". */
export function inWords(value: string): string {
  const words = plainWords(value);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A thinking effort as people read it. Without one the model decides. */
export function effortName(effort: string | null): string {
  if (effort === 'none') return 'No thinking';
  return effort === 'xhigh' ? 'Extra high' : inWords(effort ?? 'Model default');
}

/** One or more of a thing, as in "1 task" and "1,200 tasks". */
export function counted(count: number, noun: string, plural = noun + 's'): string {
  return `${count.toLocaleString('en')} ${count === 1 ? noun : plural}`;
}

/** Words that stand on their own, "All 54", as they read later in a sentence: "was all 54". */
export function midSentence(words: string): string {
  return words.charAt(0).toLowerCase() + words.slice(1);
}
