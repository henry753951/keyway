-- Phone tab bar: each person's four tabs before 更多, per context. Empty keeps the default order.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "consoleTabs" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "workspaceTabs" TEXT[] DEFAULT ARRAY[]::TEXT[];
