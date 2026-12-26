import { hashPassword } from '../accounts/passwords.js';
import type { Prisma } from '../generated/prisma/client.js';
import { createProjectToRun } from './sample-project.js';

interface Setup {
  password: string;
  adminId: string;
  /** Where the Engineer has a role. */
  sampleProjectId: string;
  harnessesFolder: string;
}

/**
 * Accounts for tests of what an Engineer, and someone with no role, may not do. No route or screen
 * can make them yet. Setup calls this only when TEST_ACCOUNTS_PASSWORD is set.
 */
export async function prepareTestAccounts(
  database: Prisma.TransactionClient,
  { password, adminId, sampleProjectId, harnessesFolder }: Setup,
): Promise<string[]> {
  const engineer = 'engineer@test.example';
  const noRole = 'no-role@test.example';
  if (await database.account.findUnique({ where: { email: engineer } })) return [];

  const passwordHash = await hashPassword(password);
  // Nobody is given a role here, so only admins can open it. It has as much to run as the other.
  await createProjectToRun(database, 'Other project', adminId, harnessesFolder);
  await database.account.create({
    data: {
      email: engineer,
      name: 'Engineer',
      passwordHash,
      roles: { create: { projectId: sampleProjectId, role: 'engineer' } },
    },
  });
  await database.account.create({ data: { email: noRole, name: 'No role', passwordHash } });
  return [`TEST_ACCOUNTS_PASSWORD is set. Test accounts made: ${engineer}, ${noRole}`];
}
