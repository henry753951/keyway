-- One-time consent before an OIDC app owned by a member learns who someone is (2026-12-09).
CREATE TABLE "ApplicationConsent" (
    "userId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "owner" TEXT NOT NULL,
    "scopes" TEXT[] NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApplicationConsent_pkey" PRIMARY KEY ("userId", "applicationId")
);
CREATE INDEX "ApplicationConsent_applicationId_idx" ON "ApplicationConsent"("applicationId");
ALTER TABLE "ApplicationConsent" ADD CONSTRAINT "ApplicationConsent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationConsent" ADD CONSTRAINT "ApplicationConsent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
