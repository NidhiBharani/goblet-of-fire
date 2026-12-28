import { BadRequestException } from '@nestjs/common';
import type { HarnessBuildStatus, Prisma } from '../generated/prisma/client.js';
import { kitSchema, type Kit } from './adapter.schema.js';

export function kitResult(status: HarnessBuildStatus | null): Kit {
  return kitSchema.parse(status?.kit ?? { passed: 0, total: 0, failures: ['No test kit result.'] });
}

export function available(status: HarnessBuildStatus | null): boolean {
  const kit = kitResult(status);
  return !!status?.installed && kit.total > 0 && kit.passed === kit.total && !kit.failures.length;
}

/** Lock the status until the config version is saved. A concurrent removal waits for it. */
export async function requireBuild(database: Prisma.TransactionClient, id: string) {
  await database.$executeRaw`SELECT 1 FROM "HarnessBuildStatus" WHERE "harnessBuildId" = ${id}::uuid FOR SHARE`;
  const build = await database.harnessBuild.findUnique({
    where: { id },
    include: { status: true },
  });
  if (!build) throw new BadRequestException('Choose an installed harness build.');
  if (!available(build.status)) {
    const kit = kitResult(build.status);
    const reason = !build.status?.installed
      ? 'This build is not installed.'
      : kit.failures.join(', ') || 'The test kit did not pass.';
    throw new BadRequestException(
      `${build.name} ${build.version}: ${reason} Save a new harness config version with an installed build.`,
    );
  }
  return build;
}
