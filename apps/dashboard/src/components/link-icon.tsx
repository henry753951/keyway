import { presetByName } from "@/features/applications/lib/icon-catalog";
import { createElement, useState } from "react";
import { cn } from "@/ui/lib/utils";

/** Where a link's icon is read; the API rechecks who may see the link on every read. */
export const linkIconSource = (appId: string, link: { id: string; iconId: string | null }) =>
  link.iconId
    ? `/api/v1/apps/${encodeURIComponent(appId)}/links/${encodeURIComponent(link.id)}/icon?v=${encodeURIComponent(link.iconId)}`
    : null;

export type IconGlyph = { icon: string; color: string | null };
export function GlyphIcon({ glyph, className }: { glyph: IconGlyph; className?: string }) {
  const Icon = presetByName(glyph.icon);
  return Icon
    ? createElement(Icon, {
        "aria-hidden": true,
        className: cn("size-4 shrink-0", className),
        color: glyph.color && /^#[0-9A-F]{6}$/.test(glyph.color) ? glyph.color : "currentColor",
      })
    : null;
}
/**
 * A link's own icon: a 圖示庫 glyph without a background is drawn in place in the chip's text
 * colour (or its own); otherwise the stored image. Nothing when the link has none or the image
 * cannot be read. Size from `className` (16 px on a 我的應用 chip).
 */
export function LinkIcon({
  appId,
  link,
  className,
}: {
  appId: string;
  link: { id: string; iconId: string | null; iconGlyph?: IconGlyph | null };
  className?: string;
}) {
  const source = linkIconSource(appId, link);
  const [failed, setFailed] = useState<string | null>(null);
  if (link.iconGlyph && presetByName(link.iconGlyph.icon))
    return <GlyphIcon glyph={link.iconGlyph} className={className} />;
  if (!source || failed === source) return null;
  return (
    <img
      src={source}
      alt=""
      aria-hidden
      width={128}
      height={128}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(source)}
      className={cn(
        "size-4 shrink-0 rounded-[24%] object-contain ring-1 ring-foreground/8",
        className,
      )}
    />
  );
}
