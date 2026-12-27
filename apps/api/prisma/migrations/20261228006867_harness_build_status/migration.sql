CREATE TABLE "HarnessBuildStatus" (
    "harnessBuildId" UUID NOT NULL,
    "installed" BOOLEAN NOT NULL DEFAULT true,
    "kit" JSONB,
    CONSTRAINT "HarnessBuildStatus_pkey" PRIMARY KEY ("harnessBuildId"),
    CONSTRAINT "HarnessBuildStatus_harnessBuildId_fkey" FOREIGN KEY ("harnessBuildId")
        REFERENCES "HarnessBuild"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
