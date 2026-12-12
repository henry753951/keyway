ALTER TABLE "Role" ADD COLUMN "team" BOOLEAN NOT NULL DEFAULT false,
                   ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX "Role_team_label_key" ON "Role" ("label") WHERE "team";
