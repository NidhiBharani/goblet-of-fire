-- CreateTable
CREATE TABLE "ProxyLink" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "address" TEXT NOT NULL,
    "encryptedKey" TEXT NOT NULL,
    "savedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ProxyLink_pkey" PRIMARY KEY ("id")
);



