import { hashPassword } from '../accounts/passwords.js';
import type { Prisma } from '../generated/prisma/client.js';
import { createProjectToRun } from './sample-project.js';

interface Setup {
  password: string;
  adminId: string;
  /** Where the Engineers have a role. */
  sampleProjectId: string;
  harnessesFolder: string;
}

/**
 * Accounts for tests of what an Engineer, another Engineer of the same project, and someone with no
 * role may not do. No route or screen can make them yet. Setup calls this only when
 * TEST_ACCOUNTS_PASSWORD is set.
 */
export async function prepareTestAccounts(
  database: Prisma.TransactionClient,
  { password, adminId, sampleProjectId, harnessesFolder }: Setup,
): Promise<string[]> {
  const accounts = [
    { email: 'engineer@test.example', name: 'Engineer', role: 'engineer' as const },
    { email: 'second-engineer@test.example', name: 'Second engineer', role: 'engineer' as const },
    { email: 'author@test.example', name: 'Author', role: 'author' as const },
    { email: 'reviewer@test.example', name: 'Reviewer', role: 'reviewer' as const },
    {
      email: 'decision-maker@test.example',
      name: 'Decision maker',
      role: 'decision_maker' as const,
    },
    { email: 'no-role@test.example', name: 'No role', role: null },
  ];
  const stored = await database.account.findMany({
    where: { email: { in: accounts.map(({ email }) => email) } },
  });
  const missing = accounts.filter(({ email }) => !stored.some((one) => one.email === email));
  if (missing.length === 0) return [];

  // Nobody is given a role here, so only admins can open it. It has as much to run as the other.
  if (stored.length === 0) {
    await createProjectToRun(database, 'Other project', adminId, harnessesFolder, true);
  }
  const passwordHash = await hashPassword(password);
  for (const { email, name, role } of missing) {
    const roles = role ? { create: { projectId: sampleProjectId, role } } : {};
    await database.account.create({ data: { email, name, passwordHash, roles } });
  }
  const made = missing.map(({ email }) => email).join(', ');
  return [`TEST_ACCOUNTS_PASSWORD is set. Test accounts made: ${made}`];
}
