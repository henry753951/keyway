import { useQuery } from "@tanstack/react-query";
import { loadAppRoutes } from "@/features/app-routes/client";
import {
  Bookmark,
  Check,
  Copy,
  KeyRound,
  ShieldCheck,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { AdminApp } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { CheckRows, ChoiceRows } from "@/components/choice-rows";
import { FieldRow, InsetGroup, insetControl } from "@/components/inset-group";
import { Input } from "@/components/ui/input";
import { roleChoices } from "@/lib/roles";
import { cn } from "@/lib/utils";

export const typeMeta: Record<
  AdminApp["type"],
  { label: string; short: string; hint: string; icon: LucideIcon }
> = {
  BOOKMARK: { label: "書籤", short: "書籤", hint: "只在入口顯示連結", icon: Bookmark },
  OIDC: { label: "OIDC 單一登入", short: "OIDC", hint: "應用以 OIDC 向入口登入", icon: KeyRound },
  SAML: {
    label: "SAML 單一登入",
    short: "SAML",
    hint: "應用以 SAML 向入口登入",
    icon: ShieldCheck,
  },
  FORWARD_AUTH: {
    label: "前置驗證",
    short: "前置驗證",
    hint: "gateway 先驗證再轉送",
    icon: Waypoints,
  },
};

/** What enabling means for each type, shown before it is confirmed. */
export function typeNote(app: Pick<AdminApp, "type">): string {
  switch (app.type) {
    case "BOOKMARK":
      return "書籤只決定誰在入口看得到它，不保護目的網址。";
    case "OIDC":
      return "請先在「SSO 設定」配置回呼網址，並把 Client ID 與 secret 填入目的應用。";
    case "SAML":
      return "請先在「SSO 設定」匯入 SP metadata，並把 IdP metadata 或公開憑證填入目的應用。";
    case "FORWARD_AUTH":
      return "需要伺服器已配置 ForwardAuth gateway 與金鑰；啟用不代表代理服務已部署。";
  }
}

export { roleChoices, roleText } from "@/lib/roles";

export const isSso = (app: Pick<AdminApp, "type">) => app.type === "OIDC" || app.type === "SAML";

/**
 * One value to copy into the other application, as a row of an InsetGroup: the label above,
 * the value in mono (wrapping, never truncated), a copy button at the end.
 */
export function CopyRow({ label, value }: { label: string; value: string | null }) {
  const [copied, setCopied] = useState(false);
  if (value === null || value === "") return null;
  return (
    <li className="pl-4">
      <div className="flex min-h-12 items-center gap-3 py-2.5 pr-2 [li+li_&]:border-t [li+li_&]:border-border/80">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] text-muted-foreground">{label}</span>
          <code className="block font-mono text-[13px] break-all whitespace-pre-wrap">{value}</code>
        </span>
        <button
          type="button"
          aria-label={copied ? `已複製 ${label}` : `複製 ${label}`}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              toast.error("無法複製，請手動選取。");
            }
          }}
          className={cn(
            "grid size-10 shrink-0 place-items-center rounded-full transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
            copied ? "text-success" : "text-link",
          )}
        >
          {copied ? (
            <Check className="size-4" aria-hidden />
          ) : (
            <Copy className="size-4" aria-hidden />
          )}
        </button>
      </div>
    </li>
  );
}

export type SelectOption<T extends string> = {
  value: T;
  label: string;
  /** A few words under the label. */
  detail?: string;
  icon?: LucideIcon;
  disabled?: boolean;
};

/**
 * Choices as rows of an InsetGroup, iOS style: a check mark on the chosen ones. One choice
 * (radio) or several (`multiple`, checkboxes). Native inputs carry the state for assistive tech.
 */
export function SelectRows<T extends string>({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: SelectOption<T>[];
} & (
  | { multiple?: false; value: T; onChange: (value: T) => void }
  | { multiple: true; value: readonly T[]; onChange: (value: T[]) => void }
)) {
  const rows = options.map(({ detail, ...option }) => ({ ...option, hint: detail }));
  if (!Array.isArray(value))
    return (
      <ChoiceRows
        name={name}
        options={rows}
        value={value as T}
        onChange={onChange as (value: T) => void}
      />
    );
  return (
    <CheckRows
      options={rows.map(({ value: key, ...option }) => ({ ...option, key }))}
      value={value}
      onChange={onChange as (value: string[]) => void}
    />
  );
}

/** Roles to pick, as check rows (who sees an entry, who may sign in). */
export function RoleRows({
  name,
  value,
  onChange,
}: {
  name: string;
  value: readonly string[];
  onChange: (value: string[]) => void;
}) {
  const { data } = useQuery({
    queryKey: ["admin", "app-routes"],
    queryFn: ({ signal }) => loadAppRoutes(signal),
  });
  const teams = data?.roles.filter((r) => /^team:[a-f0-9]{8}$/.test(r.key)) ?? [];
  const choices = [...roleChoices, ...teams];
  // Keep a saved selection visible even if the role catalog is still loading.
  const missing = value
    .filter((key) => !choices.some((r) => r.key === key))
    .map((key) => ({ key, label: key }));
  return (
    <SelectRows
      name={name}
      multiple
      options={[...choices, ...missing].map((role) => ({ value: role.key, label: role.label }))}
      value={value}
      onChange={onChange}
    />
  );
}

/** A textarea inside a stacked FieldRow: no frame of its own. */
export const textareaControl =
  "min-h-0 w-full resize-none rounded-none border-0 bg-transparent px-0 py-1 text-[15px] shadow-none focus-visible:ring-0 md:text-[15px] dark:bg-transparent";

const OTHER = "\u0000other";

/**
 * The category as its own group: the shared list as check rows, or 新類別 with a name field.
 * Entries with the same category are listed together.
 */
export function CategoryRows({
  id,
  value,
  categories,
  onChange,
}: {
  id: string;
  value: string;
  categories: readonly string[];
  onChange: (value: string) => void;
}) {
  const [typing, setTyping] = useState(value !== "" && !categories.includes(value));
  return (
    <InsetGroup caption="類別" info="同類別的應用在列表中排在一起。">
      <SelectRows
        name={`${id}-choice`}
        options={[
          ...categories.map((category) => ({ value: category, label: category })),
          { value: OTHER, label: "新類別" },
        ]}
        value={typing ? OTHER : value}
        onChange={(next) => {
          setTyping(next === OTHER);
          onChange(next === OTHER ? (categories.includes(value) ? "" : value) : next);
        }}
      />
      {typing && (
        <FieldRow id={id} label="名稱">
          <Input
            id={id}
            value={value}
            required
            maxLength={80}
            placeholder="例如：研究工具"
            onChange={(event) => onChange(event.target.value)}
            onBlur={(event) => onChange(event.target.value.trim())}
            className={insetControl}
          />
        </FieldRow>
      )}
    </InsetGroup>
  );
}

/** The frameless shared list (components/rows). */
export { rowsClass as listClass } from "@/components/rows";

/** Fields of one app that a settings page may change. */
export type AppChanges = components["schemas"]["UpdateApplication"];
