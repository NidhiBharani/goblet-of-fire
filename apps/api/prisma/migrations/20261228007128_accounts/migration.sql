-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Role" ADD VALUE 'author';
ALTER TYPE "Role" ADD VALUE 'reviewer';
ALTER TYPE "Role" ADD VALUE 'decision_maker';

-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "confirmationExpiresAt" TIMESTAMPTZ(3),
ADD COLUMN     "confirmationHash" TEXT,
ADD COLUMN     "deactivatedAt" TIMESTAMPTZ(3),
ADD COLUMN     "emailConfirmedAt" TIMESTAMPTZ(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "pendingEmail" TEXT;

-- AlterTable
ALTER TABLE "Config" ADD COLUMN "ownerId" UUID;
UPDATE "Config" SET "ownerId" = "createdById";
ALTER TABLE "Config" ALTER COLUMN "ownerId" SET NOT NULL;

-- AlterTable
ALTER TABLE "Agent" ADD COLUMN "ownerId" UUID;
UPDATE "Agent" SET "ownerId" = "createdById";
ALTER TABLE "Agent" ALTER COLUMN "ownerId" SET NOT NULL;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN "ownerId" UUID;
UPDATE "Task" SET "ownerId" = "createdById";
ALTER TABLE "Task" ALTER COLUMN "ownerId" SET NOT NULL;

-- AlterTable
ALTER TABLE "Experiment" ADD COLUMN "createdById" UUID;
UPDATE "Experiment" SET "createdById" = "ownerId";
ALTER TABLE "Experiment" ALTER COLUMN "createdById" SET NOT NULL;

-- CreateTable
CREATE TABLE "AccountSettings" (
    "id" INTEGER NOT NULL,
    "policy" JSONB NOT NULL,

    CONSTRAINT "AccountSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invitation" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "projectId" UUID,
    "role" "Role",
    "invitedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvitationLink" (
    "tokenHash" TEXT NOT NULL,
    "invitationId" UUID NOT NULL,
    "ended" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "InvitationLink_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "MailServer" (
    "id" INTEGER NOT NULL,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "security" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "encryptedPassword" TEXT,
    "from" TEXT NOT NULL,

    CONSTRAINT "MailServer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Email" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "text" TEXT,
    "senderId" UUID,
    "projectId" UUID,
    "state" TEXT NOT NULL DEFAULT 'waiting',
    "tries" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(3),
    "nextAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3),

    CONSTRAINT "Email_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessRequest" (
    "key" TEXT NOT NULL,
    "askedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AccessRequest_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "Email_state_nextAt_idx" ON "Email"("state", "nextAt");

-- CreateIndex
CREATE UNIQUE INDEX "Account_confirmationHash_key" ON "Account"("confirmationHash");

-- AddForeignKey
ALTER TABLE "Config" ADD CONSTRAINT "Config_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Agent" ADD CONSTRAINT "Agent_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Experiment" ADD CONSTRAINT "Experiment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvitationLink" ADD CONSTRAINT "InvitationLink_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "Invitation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "BehaviourProfile" ADD COLUMN "createdById" UUID, ADD COLUMN "ownerId" UUID;
UPDATE "BehaviourProfile" p SET "createdById" = COALESCE(
 (SELECT "savedById" FROM "BehaviourProfileVersion" WHERE "profileId"=p.id AND number=1),
 (SELECT "createdById" FROM "Project" WHERE id=p."projectId"));
UPDATE "BehaviourProfile" SET "ownerId" = "createdById";
ALTER TABLE "BehaviourProfile"
 ALTER COLUMN "createdById" SET NOT NULL,
 ALTER COLUMN "ownerId" SET NOT NULL,
 ADD FOREIGN KEY ("createdById") REFERENCES "Account"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 ADD FOREIGN KEY ("ownerId") REFERENCES "Account"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
