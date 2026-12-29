-- A limits-only edit leaves the proxy address and key in the environment.
ALTER TABLE "ProxyLink"
  ADD COLUMN "limits" JSONB NOT NULL DEFAULT '{}',
  ALTER COLUMN "address" DROP NOT NULL,
  ALTER COLUMN "encryptedKey" DROP NOT NULL,
  ADD CONSTRAINT "ProxyLink_credentials" CHECK (("address" IS NULL) = ("encryptedKey" IS NULL));
