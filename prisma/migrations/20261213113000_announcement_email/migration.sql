ALTER TABLE "Announcement" ADD COLUMN "forceEmail" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "AnnouncementEmailState" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED', 'UNKNOWN');

CREATE TABLE "AnnouncementEmail" (
    "announcementId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "addressHash" CHAR(64) NOT NULL,
    "state" "AnnouncementEmailState" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    CONSTRAINT "AnnouncementEmail_pkey" PRIMARY KEY ("announcementId","userId"),
    CONSTRAINT "AnnouncementEmail_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AnnouncementEmail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AnnouncementEmail_state_nextAt_idx" ON "AnnouncementEmail"("state", "nextAt");
CREATE INDEX "AnnouncementEmail_userId_idx" ON "AnnouncementEmail"("userId");
