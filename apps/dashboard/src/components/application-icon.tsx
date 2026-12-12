import type { DirectoryApp } from "@/api/contract";
import { AppTile } from "./app-tile";

/** The API rechecks visibility on every image read; unavailable icons fall back to the name. */
export function ApplicationIcon({ app }: { app: Pick<DirectoryApp, "id" | "name" | "iconId"> }) {
  const source = app.iconId
    ? `/api/v1/apps/${encodeURIComponent(app.id)}/icon?v=${app.iconId}`
    : null;
  return <AppTile name={app.name} source={source} className="size-10 text-base" />;
}
