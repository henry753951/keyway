import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { DirectoryApp } from "../src/api/contract";
import { AppRow } from "../src/features/apps/components/app-row";
import { AppsPage } from "../src/features/apps/pages/apps-page";
import { TooltipProvider } from "../src/ui/tooltip";

const example: DirectoryApp = {
  id: "10000000-0000-4000-8000-000000000001",
  slug: "files",
  name: "Files",
  description: "共享檔案",
  category: "服務",
  type: "BOOKMARK",
  url: "https://files.example.org/",
  favorite: true,
  lastOpenedAt: "2026-01-01T12:00:00.000Z",
  maintenance: null,
  iconId: null,
  links: [
    {
      id: "10000000-0000-4000-8000-000000000002",
      label: "相簿",
      url: "https://files.example.org/photos/",
      iconId: null,
      iconGlyph: { icon: "ImageIcon", color: null },
    },
  ],
  section: "category",
  owner: null,
  sortOrder: 0,
};

function row(props: Partial<DirectoryApp>, showOwner = false) {
  return renderToStaticMarkup(
    <AppRow
      app={{ ...example, ...props }}
      saving={false}
      showOwner={showOwner}
      onOpen={() => {}}
      onFavorite={() => {}}
    />,
  );
}

test("the launcher exposes secondary addresses directly and keeps maintenance alternatives first", () => {
  const markup = row({
    maintenance: { reason: "升級", alternativeUrl: "https://mirror.example.org/" },
  });
  expect(markup).toContain("維護中 · 升級");
  expect(markup).toContain("開啟Files的替代入口（新分頁）");
  expect(markup).toContain("開啟Files的相簿（新分頁）");
  expect(markup.indexOf("https://mirror.example.org/")).toBeLessThan(
    markup.indexOf("https://files.example.org/photos/"),
  );
  expect(markup.match(/data-app-launch=/g)).toHaveLength(3);
  expect(markup.match(/rel="noopener noreferrer"/g)).toHaveLength(3);
  expect(markup).toContain('aria-pressed="true"');
  expect(markup).toContain('data-tour="app-favorite"');
  expect(markup).not.toContain("aria-haspopup");
});

test("an unset address never opens the current page and member ownership is contextual", () => {
  const empty = row({ url: "", links: [] });
  expect(empty).toContain("尚未設定網域");
  expect(empty).not.toContain("<a ");
  const app = {
    owner: { kind: "person", id: example.id, name: "Alex" },
    description: "",
    type: "OIDC",
  } as const;
  expect(row(app, true)).toContain("Alex · 單一登入");
  expect(row(app)).not.toContain("Alex");
});

function launcher(apps: DirectoryApp[], showRecent?: boolean, search = "") {
  const client = new QueryClient();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { search, pathname: "/" }, navigator },
  });
  try {
    client.setQueryData(["apps"], apps);
    if (showRecent !== undefined) client.setQueryData(["me", "directory-settings"], { showRecent });
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <AppsPage />
        </TooltipProvider>
      </QueryClientProvider>,
    );
  } finally {
    client.clear();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

test("show recent waits for the preference, then renders the latest six between favorites and categories", () => {
  const apps = Array.from({ length: 8 }, (_, i) => ({
    ...example,
    id: String(i),
    name: "App" + i,
    favorite: i === 1,
    lastOpenedAt: "2026-01-0" + (i + 1) + "T00:00:00.000Z",
  }));
  const pending = launcher(apps);
  expect(pending).not.toContain("App1");
  expect(pending).toContain('data-tour="apps-search"');
  expect(pending).toContain('data-tour="apps-recent"');
  const hidden = launcher(apps, false);
  expect(hidden).not.toContain('aria-label="最近使用"');
  expect(hidden).toContain('aria-label="服務"');
  const ready = launcher(apps, true);
  const favorite = ready.indexOf('aria-label="收藏"');
  const recent = ready.indexOf('aria-label="最近使用"');
  const category = ready.indexOf('aria-label="服務"');
  expect(favorite).toBeGreaterThan(-1);
  expect(recent).toBeGreaterThan(favorite);
  expect(category).toBeGreaterThan(recent);
  const section = ready.slice(recent, category);
  expect(section.match(/開啟App\d（新分頁）/g)).toHaveLength(6);
  expect(section.indexOf("App7")).toBeLessThan(section.indexOf("App2"));
  expect(section).not.toContain("App1");
  expect(launcher(apps, true, "?q=App3")).not.toContain("App7");
});
