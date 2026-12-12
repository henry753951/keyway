import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountPage } from "../src/features/account/pages/account-page";
import { ReauthProvider } from "../src/features/account/reauth/reauth-context";
import { TooltipProvider } from "../src/components/ui/tooltip";

test("account summary exposes username as a settings row without an inline editor", () => {
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <ReauthProvider userId="test-user">
          <AccountPage
            me={{
              id: "test-user",
              username: "member",
              displayName: "Member",
              email: "member@example.test",
              status: "ACTIVE",
              roles: ["member", "admin"],
              recoveryRequired: false,
            }}
            goTo={() => {}}
            onMeChanged={async () => {}}
          />
        </ReauthProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  expect(html).toContain('href="#username"');
  expect(html).toContain('href="#email"');
  expect(html).toContain("帳號安全");
  expect(html).not.toContain("<form");
  expect(html).not.toContain("<input");
  expect(html).not.toContain("儲存使用者名稱");
  expect(html).toContain("成員、管理員");
  expect(html).not.toContain("member,admin");
});
