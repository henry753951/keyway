-- CreateEnum
CREATE TYPE "NasTrustMode" AS ENUM ('PINNED', 'CA');

-- CreateTable
CREATE TABLE "NasConnection" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "origin" VARCHAR(255) NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "passwordCiphertext" TEXT NOT NULL,
    "trustMode" "NasTrustMode" NOT NULL,
    "certSha256" VARCHAR(95) NOT NULL,
    "certPem" TEXT NOT NULL,
    "certSubject" TEXT,
    "certIssuer" TEXT,
    "certValidFrom" TIMESTAMP(3),
    "certValidTo" TIMESTAMP(3),
    "serverName" VARCHAR(253),
    "automaticSync" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NasConnection_pkey" PRIMARY KEY ("id")
);


-- One row only: the saved DSM connection (NAS_API_* env settings take precedence).
ALTER TABLE "NasConnection" ADD CONSTRAINT "NasConnection_single_row" CHECK ("id" = 1);
