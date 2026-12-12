import { getApps } from "@/api/client";
import type { DirectoryApp } from "@/api/contract";
import { useResource } from "@/hooks/use-resource";
import { DEFAULT_CATEGORY, sectionTitle } from "@/lib/application-category";
import { ChoiceRows } from "@/ui/choice-rows";
import { Section, ActionRow } from "@/ui/list";

type Listed = Pick<DirectoryApp, "category" | "section" | "name" | "id" | "sortOrder">;
type Target = Pick<Listed, "category" | "section"> & { id?: string };
export function newEntry(category: string): Target {
  return {
    category,
    section: category.trim() && category.trim() !== DEFAULT_CATEGORY ? "category" : "member",
  };
}
export function neighbours(apps: readonly Listed[], target: Target) {
  return apps
    .filter(
      (app) =>
        app.id !== target.id &&
        app.section === target.section &&
        (target.section !== "category" || app.category.trim() === target.category.trim()),
    )
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        a.name.localeCompare(b.name, "zh-Hant") ||
        a.id.localeCompare(b.id),
    );
}
export type Placement = { listed: boolean; after?: string | null };

/** Never send a hidden or stale anchor when the category changes. */
export function DirectoryPosition({
  target,
  after,
  onChange,
}: {
  target: Target;
  after: string | null | undefined;
  onChange: (value: string | null | undefined) => void;
}) {
  const [resource, reload] = useResource(getApps, ["apps"], true, true);
  if (resource.status === "loading") return null;
  if (resource.status === "error")
    return (
      <Section label="位置">
        <ActionRow label="無法載入位置，請重試" onClick={reload} />
      </Section>
    );
  const peers = neighbours(resource.value, target);
  if (peers.length === 0) return null;
  const last = peers.at(-1)!;
  const value = after === undefined ? "auto" : after === null ? "start" : after;
  return (
    <Section caption="位置" info={`在「${sectionTitle(target)}」中的順序。`}>
      <ChoiceRows
        name="directory-position"
        value={value}
        onChange={(v) => onChange(v === "auto" ? undefined : v === "start" ? null : v)}
        options={[
          { value: "auto", label: target.id ? "維持目前位置" : "預設位置" },
          { value: "start", label: "最前面" },
          ...peers.map((app) => ({
            value: app.id,
            label: app.id === last.id ? "最後面" : `放在 ${app.name} 之後`,
          })),
        ]}
      />
    </Section>
  );
}
