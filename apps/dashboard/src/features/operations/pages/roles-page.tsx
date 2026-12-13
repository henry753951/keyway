import { ViewTransition } from "@/components/view-transition";
import { useState } from "react";
import { PageHeader } from "@/components/page-layout";
import { useNestedPages } from "@/lib/nested-pages";
import { RolesList, RoleView } from "../roles/roles-view";
const base = "/admin/roles";
const parse = (pathname: string) => /^\/admin\/roles\/([a-f0-9-]{36})$/.exec(pathname)?.[1] ?? "";
const path = (id: string) => (id ? base + "/" + id : base);
export default function RolesPage() {
  const { view, go, back, replace } = useNestedPages(parse, path);
  const [name, setName] = useState("");
  const title = view ? name || "團隊角色" : "角色";
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: "管理主控台", href: "/admin" },
          { label: "角色", href: base, onNavigate: () => back("") },
          ...(view ? [{ label: title, href: path(view) }] : []),
        ]}
      />
      <ViewTransition viewKey={path(view)} depth={view ? 1 : 0}>
        {view ? (
          <RoleView key={view} id={view} onTitle={setName} onDeleted={() => replace("")} />
        ) : (
          <RolesList
            open={(id) => {
              setName("");
              go(id);
            }}
          />
        )}
      </ViewTransition>
    </>
  );
}
