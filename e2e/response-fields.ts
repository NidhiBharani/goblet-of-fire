export function text(value: unknown, key: string): string {
  if (value && typeof value === 'object')
    for (const [name, item] of Object.entries(value))
      if (name === key && typeof item === 'string') return item;
  throw Error('Expected ' + key);
}
export function named(list: unknown, name: string) {
  if (!Array.isArray(list)) throw Error('Expected a list');
  const found: unknown = list.find((item: unknown) => text(item, 'name') === name);
  return found;
}
