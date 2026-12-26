import { writePasswordLink } from '../accounts/password-links.js';
import { Database } from '../database/database.js';
import type { Settings } from '../settings.js';

interface SetupOptions {
  /** Write a new link for the first admin, even if theirs still works or they have a password. */
  newLink: boolean;
  /** Writes one line to the setup log. */
  write: (line: string) => void;
}

/** Prepares the platform's data. It runs on every start and changes nothing that is already there. */
export async function setUp(settings: Settings, options: SetupOptions): Promise<void> {
  const database = new Database(settings);
  try {
    await prepareFirstAdmin(database, settings, options);
  } finally {
    await database.$disconnect();
  }
}

/** Any fixed number: setup holds this PostgreSQL lock, so two starts at once take turns. */
const SETUP_LOCK = 4_160;

async function prepareFirstAdmin(
  database: Database,
  settings: Settings,
  { newLink, write }: SetupOptions,
): Promise<void> {
  const lines = await database.$transaction(async (transaction) => {
    await transaction.$executeRaw`SELECT pg_advisory_xact_lock(${SETUP_LOCK})`;
    const email = settings.adminEmail;
    const existing = await transaction.account.findFirst({
      where: { admin: true },
      orderBy: { createdAt: 'asc' },
      include: { passwordLink: true },
    });
    const admin =
      existing ??
      (await transaction.account.create({ data: { email, name: nameFrom(email), admin: true } }));

    if (existing && !newLink) {
      if (existing.passwordHash !== null) return [];
      const expiresAt = existing.passwordLink?.expiresAt;
      if (expiresAt && expiresAt > new Date()) {
        return [
          `${admin.email} has not set a password yet.`,
          `The link written to this log earlier works until ${expiresAt.toISOString()}.`,
          'If it is lost, run setup with --new-link for another one.',
        ];
      }
    }
    return [
      existing ? `New link for ${admin.email}` : `Admin account made for ${admin.email}`,
      'Set its password here. This link works once:',
      await writePasswordLink(transaction, settings, admin.id),
    ];
  });
  // Only after the change is saved, so the log never holds a link that does not exist.
  for (const line of lines) write(line);
}

/** Only the address is known, so the name is the part before the @, such as Mara. */
function nameFrom(email: string): string {
  const [name = email] = email.split('@');
  return name.charAt(0).toUpperCase() + name.slice(1);
}
