import type { Preset } from './plan.js';

interface Definition {
  name: string;
  /** The one thing it varies. */
  variable: string;
}

const definitions: Record<Preset, Definition> = {
  'model comparison': { name: 'Model comparison', variable: 'Model' },
  'harness comparison': { name: 'Harness comparison', variable: 'Harness' },
  'harness upgrade': { name: 'Harness upgrade', variable: 'Harness version' },
  'skill impact': { name: 'Skill impact', variable: 'Skill' },
  'memory impact': { name: 'Memory impact', variable: 'Memory' },
};

/** What an experiment with these presets varies, in words. */
export function variableOf(presets: Preset[]): string | null {
  if (presets.length === 0) return null;
  return presets
    .map((preset, index) => {
      const { variable } = definitions[preset];
      return index === 0 ? variable : variable.toLowerCase();
    })
    .join(', ');
}
