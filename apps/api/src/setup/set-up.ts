import { installDemo } from '../platform/demo.js';
import { prepareModels } from '../models/versions.js';
import { importCapabilities } from '../capabilities/entries.js';
import { savePasswordLink } from '../accounts/password-links.js';
import { linkFor } from '../accounts/secret-token.js';
import { activeAdmin } from '../platform/roles.js';
import { Database } from '../database/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Settings } from '../settings.js';
import { registerBuilds } from './harness-folder.js';
import { prepareSampleProject } from './sample-project.js';
import { prepareTestAccounts } from './test-accounts.js';
import { prepareTestConfigs } from './test-configs.js';
import { prepareTestExperiments } from './test-experiments.js';
import { prepareTestTasks } from './test-tasks.js';

interface SetupOptions {
  singleTaskFixture?: boolean;
  /** Write a new link for the first admin, even if theirs still works or they have a password. */
  newLink: boolean;
  /** Writes one line to the setup log. */
  write: (line: string) => void;
}

/** Any fixed number: setup holds this PostgreSQL lock, so two starts at once take turns. */
const SETUP_LOCK = 4_160;
/** Enough for a first start on a slow machine, and for a start that waits for another to finish. */
const SETUP_LIMITS = { timeout: 120_000 };

/** Prepares the platform's data. It runs on every start and changes nothing that is already there. */
export async function setUp(
  settings: Settings,
  { newLink, write, singleTaskFixture = false }: SetupOptions,
): Promise<void> {
  const database = new Database(settings);
  try {
    const lines = await database.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(${SETUP_LOCK})`;
      const admin = await prepareFirstAdmin(transaction, settings, newLink);
      const { harnessesFolder } = settings;
      await registerBuilds(transaction, harnessesFolder);
      await importCapabilities(transaction, harnessesFolder);
      const fixture = singleTaskFixture || settings.testTasks;
      const sample = await prepareSampleProject(transaction, admin.id, harnessesFolder, fixture);
      if (settings.testTasks) {
        await prepareTestTasks(transaction, sample.id, admin.id, harnessesFolder);
        await prepareTestConfigs(transaction, sample.id, admin.id);
        await prepareTestExperiments(transaction, sample.id, admin.id);
      }
      await prepareModels(transaction);
      if (!singleTaskFixture) await installDemo(transaction, admin.id);
      const password = settings.testAccountsPassword;
      if (password === undefined) return admin.lines;
      const lines = await prepareTestAccounts(transaction, {
        password,
        adminId: admin.id,
        sampleProjectId: sample.id,
        harnessesFolder,
      });
      return [...admin.lines, ...lines];
    }, SETUP_LIMITS);
    // Only after the change is saved, so the log never holds a link that does not exist.
    for (const line of lines) write(line);
  } finally {
    await database.$disconnect();
  }
}

/** Makes sure there is an admin, and a way for them to set a password. */
async function prepareFirstAdmin(
  database: Prisma.TransactionClient,
  settings: Settings,
  newLink: boolean,
): Promise<{ id: string; lines: string[] }> {
  const email = settings.adminEmail;
  const existing = await database.account.findFirst({
    where: activeAdmin,
    orderBy: { createdAt: 'asc' },
    include: { passwordLink: true },
  });
  if (existing && !newLink) {
    if (existing.passwordHash !== null) return { id: existing.id, lines: [] };
    const expiresAt = existing.passwordLink?.expiresAt;
    if (expiresAt && expiresAt > new Date()) {
      const lines = [
        `${existing.email} has not set a password yet.`,
        `The link written to this log earlier works until ${expiresAt.toISOString()}.`,
        'If it is lost, this command writes another one:',
        '  docker compose run --rm migrate node dist/setup.js --new-link',
      ];
      return { id: existing.id, lines };
    }
  }

  const admin =
    existing ??
    (await database.account.create({ data: { email, name: nameFrom(email), admin: true } }));
  const { link, ...stored } = linkFor('start', settings.firstAdminLinkHours, settings.publicUrl);
  await savePasswordLink(database, admin.id, stored);
  const lines = [
    existing ? `New link for ${admin.email}` : `Admin account made for ${admin.email}`,
    'Set its password here. This link works once:',
    link,
  ];
  return { id: admin.id, lines };
}

/** Only the address is known, so the name is the part before the @, such as Mara. */
function nameFrom(email: string): string {
  const [name = email] = email.split('@');
  return name.charAt(0).toUpperCase() + name.slice(1);
}
