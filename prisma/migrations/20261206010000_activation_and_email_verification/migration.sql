-- "emailVerifiedAt" meant "activated"; it keeps that meaning under its own name.
ALTER TABLE "User" RENAME COLUMN "emailVerifiedAt" TO "activatedAt";

-- A real verification: set only by an email code or a mailed invite link.
ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

ALTER TABLE "UserInvite" ADD COLUMN "mailedTo" TEXT;
