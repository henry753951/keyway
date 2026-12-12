-- CreateEnum
CREATE TYPE "SignInRequestState" AS ENUM ('PENDING', 'APPROVED', 'DENIED', 'MISMATCH', 'EXPIRED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "AuthMethod" ADD VALUE 'DEVICE';

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "acceptsSignInRequests" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "approvedBy" VARCHAR(120),
ADD COLUMN     "streamSeenAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "deviceApprovalSignIn" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "SignInRequest" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "nonceHash" VARCHAR(64) NOT NULL,
    "number" INTEGER NOT NULL,
    "choices" INTEGER[],
    "userAgent" VARCHAR(400),
    "ipAddress" VARCHAR(64),
    "reach" VARCHAR(10) NOT NULL,
    "pushedTo" UUID[],
    "state" "SignInRequestState" NOT NULL DEFAULT 'PENDING',
    "askedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "approverSessionId" UUID,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignInRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SignInRequest_userId_state_expiresAt_idx" ON "SignInRequest"("userId", "state", "expiresAt");

-- CreateIndex
CREATE INDEX "SignInRequest_createdAt_idx" ON "SignInRequest"("createdAt");

-- AddForeignKey
ALTER TABLE "SignInRequest" ADD CONSTRAINT "SignInRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
