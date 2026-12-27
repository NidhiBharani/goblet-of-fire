import type { HarnessBuildStatus } from '../generated/prisma/client.js';
import { kitSchema, type Kit } from './adapter.schema.js';

export function kitResult(status: HarnessBuildStatus | null): Kit {
  return kitSchema.parse(status?.kit ?? { passed: 0, total: 0, failures: ['No test kit result.'] });
}

export function available(status: HarnessBuildStatus | null): boolean {
  const kit = kitResult(status);
  return !!status?.installed && kit.total > 0 && kit.passed === kit.total && !kit.failures.length;
}
