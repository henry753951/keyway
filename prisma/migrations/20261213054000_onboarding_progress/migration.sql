-- The first-sign-in guide: the revision each person finished or closed.
CREATE TYPE "OnboardingOutcome" AS ENUM ('COMPLETED', 'DISMISSED');

CREATE TABLE "OnboardingProgress" (
    "userId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "outcome" "OnboardingOutcome" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OnboardingProgress_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "OnboardingProgress" ADD CONSTRAINT "OnboardingProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
