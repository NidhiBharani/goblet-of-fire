import { configPartNames } from '@goblet/api/config-difference';
import type { Report } from '@goblet/api/report';
export { reportAnswer, type Report } from '@goblet/api/report';

/** How many trials a report sends its reader to. */
export const MOST_TRIALS = 3;

export function configName(r: Report, id: string) {
  const config = r.configs.find((c) => c.versionId === id);
  return config ? config.name + ' v' + String(config.number) : id;
}

/** A limitation in words. The API names what differs between two configs by its key. */
export function sayLimitation({ code, words }: Report['limitations'][number]): string {
  if (code !== 'several_changes') return words;
  const names = new Map<string, string>(Object.entries(configPartNames));
  const key = `(?:${[...names.keys()].join('|')})`;
  return words.replace(new RegExp(`(?<= changes )${key}(?:, ${key})*(?=\\.)`, 'g'), (parts) =>
    new Intl.ListFormat('en-GB').format(
      parts.split(', ').map((part) => (names.get(part) ?? part).toLowerCase()),
    ),
  );
}
