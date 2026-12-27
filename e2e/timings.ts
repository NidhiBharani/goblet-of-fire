import type { Reporter, TestCase, TestResult, TestStep } from '@playwright/test/reporter';
import { basename } from 'node:path';

// Measure wall time, including failed assertions. Concurrent expectations and
// polling steps can overlap. Count each millisecond at most once.
export default class Timings implements Reporter {
  private readonly files = new Map<string, number>();

  onTestEnd(test: TestCase, result: TestResult) {
    const file = basename(test.location.file);
    this.files.set(file, (this.files.get(file) ?? 0) + result.duration);
    let login = 0,
      waiting = 0,
      until = result.startTime.getTime();
    const visit = (step: TestStep) => {
      const signIn = step.title === 'Sign in through the API';
      if (!signIn && step.category !== 'expect' && !step.title.startsWith('page.waitFor')) {
        for (const child of step.steps) visit(child);
        return;
      }
      const start = step.startTime.getTime();
      const end = Math.min(start + step.duration, result.startTime.getTime() + result.duration);
      const duration = Math.max(0, end - Math.max(start, until));
      until = Math.max(until, end);
      if (signIn) login += duration;
      else waiting += duration;
    };
    for (const step of result.steps) visit(step);
    console.log(file, test.title, {
      signInMs: login,
      waitMs: waiting,
      testMs: result.duration - login - waiting,
    });
  }

  onEnd() {
    for (const [file, duration] of this.files) console.log(file, 'total (ms)', duration);
  }
}
