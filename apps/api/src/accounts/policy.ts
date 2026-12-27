import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Database } from '../database/database.js';
import { SETTINGS, type Settings } from '../settings.js';
import {
  accountSettingsSchema,
  type AccountSettings,
  type AccountState,
} from './account.schema.js';
import { reasonToRefuse } from './passwords.js';

export function stateOf(person: {
  deactivatedAt: Date | null;
  emailConfirmedAt: Date | null;
  admin: boolean;
  roles: unknown[];
}): AccountState {
  if (person.deactivatedAt) return 'deactivated';
  if (!person.emailConfirmedAt) return 'unconfirmed';
  return person.admin || person.roles.length ? 'active' : 'pending';
}

export function checkPassword(password: string, policy: AccountSettings) {
  const reason = reasonToRefuse(password, policy.passwordMinLength);
  if (reason) throw new BadRequestException(reason);
}

@Injectable()
export class Policy {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly defaults: Settings,
  ) {}
  async read(): Promise<AccountSettings> {
    const saved = await this.db.accountSettings.findUnique({ where: { id: 1 } });
    return accountSettingsSchema.parse(
      saved?.policy ?? { ...this.defaults, mode: 'open_with_approval', domains: [] },
    );
  }
}
