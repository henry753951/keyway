import type { TourDef } from "./model";

export const tourIds = ["app.add", "announce.post"] as const;
export type TourId = (typeof tourIds)[number];

export const isTourId = (value: string): value is TourId =>
  (tourIds as readonly string[]).includes(value);

/** Used both by the instructions and the controls, including portaled submit buttons. */
export const tourAnchors = {
  appNew: "apps-new",
  appKind: "app-kind",
  appSubmit: "app-form-submit",
  announceNew: "announce-new",
  announceSubmit: "announce-submit",
} as const;

const services = ({ roles }: { roles: readonly string[] }) =>
  roles.includes("admin") || roles.includes("member");

export const tours: readonly TourDef<TourId>[] = [
  {
    id: "app.add",
    title: "新增應用",
    summary: "書籤、單一登入或自架服務",
    start: "/services/apps",
    available: services,
    steps: [
      {
        anchor: tourAnchors.appNew,
        title: "按「新增」",
        until: { kind: "path", match: /^\/services\/apps\/new$/ },
      },
      {
        anchor: tourAnchors.appKind,
        title: "選擇應用種類",
        body: "選擇書籤、單一登入或自架服務。",
        until: { kind: "path", match: /^\/services\/apps\/new\/(bookmark|sso|route)$/ },
      },
      {
        anchor: tourAnchors.appSubmit,
        title: "填寫應用資料",
        form: true,
        body: "依序填寫，最後檢查內容並建立。",
        until: { kind: "success" },
      },
    ],
  },
  {
    id: "announce.post",
    title: "發佈公告",
    summary: "選擇通知對象並發佈公告",
    start: "/announcements",
    available: services,
    steps: [
      {
        anchor: tourAnchors.announceNew,
        title: "按「新增」",
        until: { kind: "path", match: /^\/announcements\/new$/ },
      },
      {
        anchor: tourAnchors.announceSubmit,
        title: "預覽並發佈",
        body: "填寫標題、內文與對象，預覽確認後按發佈。",
        form: true,
        until: { kind: "success" },
      },
    ],
  },
];

export const tourById = (id: string) => tours.find((tour) => tour.id === id);
