-- An application or one of its links can have an image or a Lucide preset.
ALTER TABLE "ApplicationIconObject"
  ADD COLUMN "presetIcon" VARCHAR(100),
  ADD COLUMN "presetColor" VARCHAR(7),
  ADD COLUMN "presetGlyphColor" VARCHAR(7),
  ADD CONSTRAINT "ApplicationIconObject_preset_check" CHECK (
    ("presetIcon" IS NULL AND "presetColor" IS NULL AND "presetGlyphColor" IS NULL)
    OR ("presetIcon" IS NOT NULL AND "presetIcon" ~ '^[A-Z][A-Za-z0-9]{0,95}Icon$' AND (
      ("presetColor" IS NOT NULL AND "presetColor" ~ '^#[0-9A-F]{6}$' AND "presetGlyphColor" IS NULL)
      OR ("presetColor" IS NULL AND ("presetGlyphColor" IS NULL OR "presetGlyphColor" ~ '^#[0-9A-F]{6}$'))
    ))
  );
ALTER TABLE "ApplicationLink" ADD COLUMN "iconId" UUID;
CREATE UNIQUE INDEX "ApplicationLink_iconId_key" ON "ApplicationLink"("iconId");
ALTER TABLE "ApplicationLink" ADD CONSTRAINT "ApplicationLink_iconId_fkey"
  FOREIGN KEY ("iconId") REFERENCES "ApplicationIconObject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
