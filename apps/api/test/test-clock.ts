import { performance } from 'node:perf_hooks';

export type Phase = 'build' | 'start' | 'signIn' | 'wait';
const spans: { phase: Phase; start: number; end: number }[] = [];

export function record(phase: Phase, start: number, end: number) {
  if (process.env['GOF_TIMES']) spans.push({ phase, start, end });
}

export async function measure<T>(phase: Phase, run: () => Promise<T>) {
  if (!process.env['GOF_TIMES']) return run();
  const start = performance.now();
  try {
    return await run();
  } finally {
    record(phase, start, performance.now());
  }
}

// A sign-in can include a password link, and multiple trials can be
// polled at once. Count wall time once, even when operations overlap.
export function report(file: string, name: string, since: number) {
  const end = performance.now();
  const totals = { build: 0, start: 0, signIn: 0, wait: 0 };
  let covered = since;
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    if (span.end <= covered) continue;
    totals[span.phase] += span.end - Math.max(covered, span.start);
    covered = span.end;
  }
  const duration = Math.round(end - since);
  const buildMs = Math.round(totals.build),
    startMs = Math.round(totals.start),
    signInMs = Math.round(totals.signIn),
    waitMs = Math.round(totals.wait);
  console.log(
    'timing',
    JSON.stringify({
      file,
      name,
      buildMs,
      startMs,
      signInMs,
      waitMs,
      testMs: Math.max(0, duration - buildMs - startMs - signInMs - waitMs),
      duration,
    }),
  );
}
