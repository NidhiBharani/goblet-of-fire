import { hashPassword } from '../accounts/passwords.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * Accounts for tests of what an Engineer, and someone with no role, may not do. No route or screen
 * can make them yet. Setup calls this only when TEST_ACCOUNTS_PASSWORD is set.
 */
export async function prepareTestAccounts(
  database: Prisma.TransactionClient,
  password: string,
  adminId: string,
): Promise<string[]> {
  const engineer = 'engineer@test.example';
  const noRole = 'no-role@test.example';
  if (await database.account.findUnique({ where: { email: engineer } })) return [];

  const passwordHash = await hashPassword(password);
  const project = await database.project.create({
    data: { name: 'Engineer project', createdById: adminId },
  });
  // Nobody is given a role here, so only admins can open it.
  await database.project.create({ data: { name: 'Other project', createdById: adminId } });
  await database.account.create({
    data: {
      email: engineer,
      name: 'Engineer',
      passwordHash,
      roles: { create: { projectId: project.id, role: 'engineer' } },
    },
  });
  await database.account.create({ data: { email: noRole, name: 'No role', passwordHash } });
  return [`TEST_ACCOUNTS_PASSWORD is set. Test accounts made: ${engineer}, ${noRole}`];
}
