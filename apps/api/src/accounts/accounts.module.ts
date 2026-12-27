import { ChoicesController } from '../email/choices.controller.js';
import { SharesController } from '../email/shares.controller.js';
import { PeopleController } from './people.controller.js';
import { Invitations } from './invitations.js';
import { InvitationsController } from './invitations.controller.js';
import { Policy } from './policy.js';
import { Registration } from './registration.js';
import { ProfileController } from './profile.controller.js';
import { DeliveryWorker } from '../email/delivery.js';
import { MailController } from '../email/mail.controller.js';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessGuard } from '../access/access.guard.js';
import { AccountsController } from './accounts.controller.js';
import { Accounts } from './accounts.js';
import { Sessions } from './sessions.js';
import { SignInLimit } from './sign-in-limit.js';

@Module({
  controllers: [
    SharesController,
    ChoicesController,
    PeopleController,
    InvitationsController,
    ProfileController,
    MailController,
    AccountsController,
  ],
  exports: [DeliveryWorker],
  providers: [
    Invitations,
    Policy,
    Registration,
    DeliveryWorker,
    Accounts,
    Sessions,
    SignInLimit,
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
})
export class AccountsModule {}
