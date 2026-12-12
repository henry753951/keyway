import type { NewKind } from "./views";

/*
 * The words of 新增應用 and its 說明 (Keyway only: no Connect, no mail). The picker tells the
 * three kinds apart; 說明 carries only what the picker leaves open: which kind to pick, and what
 * a 自架服務 can reach. They never repeat each other's sentences.
 */

/** The picker's line per kind (≤ 14 characters) and two short points. */
export const picker: Record<NewKind, { short: string; points: string[] }> = {
  bookmark: {
    short: "只放連結",
    points: ["控制誰在我的應用裡看得到", "網址本身不受保護", "例：課程網站、外部文件"],
  },
  sso: {
    short: "服務已支援登入協定",
    points: ["用 Keyway 帳號登入", "支援 OIDC 或 SAML", "例：GitLab、Grafana"],
  },
  route: {
    short: "發佈你架的服務",
    points: ["名稱.apps.example.com", "入口可以先要求登入", "例：Jupyter、模型 API"],
  },
};

export const kindName: Record<NewKind, string> = {
  bookmark: "書籤",
  sso: "單一登入應用",
  route: "自架服務",
};

/** The picker's title ⓘ: how the kinds differ in one line, and the link to 說明. */
export const pickerInfo = "三種應用的差別在誰檢查登入。";

export type HelpPage = {
  id: "choose" | "reach";
  title: string;
  line: string;
  /** The reasoning behind ⓘ; the rest is in 了解更多. */
  info: string;
};

/** 說明: two pages, one line each, the reasoning behind ⓘ. */
export const help: HelpPage[] = [
  {
    id: "choose",
    title: "選哪一種",
    line: "服務自己支援 OIDC 或 SAML，選單一登入應用；不支援，選自架服務。",
    info: "自架服務的入口會先要求 Keyway 登入，服務本身不必支援任何登入協定。兩種都行時，自架服務還能限角色，或改成免登入。",
  },
  {
    id: "reach",
    title: "開放的範圍",
    line: "自架服務能連到核准網段裡的任何連接埠。",
    info: "網段由管理員核准。能新增自架服務的人，都能開放核准網段裡的任何服務；不該公開的管理介面，不要放進核准網段。",
  },
];
