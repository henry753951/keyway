import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type AnnouncementSummary = components["schemas"]["AnnouncementSummary"];
export type Announcement = components["schemas"]["Announcement"];
export type AnnouncementList = components["schemas"]["AnnouncementList"];
export type AnnouncementOptions = components["schemas"]["AnnouncementOptions"];
export type AnnouncementReach = components["schemas"]["AnnouncementReach"];
export type AnnouncementDeletion = components["schemas"]["AnnouncementDeletion"];
export type NewAnnouncement = components["schemas"]["CreateAnnouncement"];
export type AnnouncementPatch = components["schemas"]["UpdateAnnouncement"];
export type Audience = components["schemas"]["AnnouncementAudience"];
export type Category = NonNullable<AnnouncementSummary["category"]>;
export type ListStatus = "current" | "expired";

export const categoryValues = [
  "UPDATE",
  "FEATURE",
  "NEW_APP",
  "MAINTENANCE",
  "REQUEST",
] as const satisfies readonly Category[];

/** Query keys under ["notifications"]: a push that arrives refreshes them with the bell. */
export const announcementKeys = {
  all: ["notifications", "announcements"] as const,
  unread: ["notifications", "announcements", "unread"] as const,
  list: (status: ListStatus) => ["notifications", "announcements", "list", status] as const,
  detail: (id: string) => ["notifications", "announcements", "detail", id] as const,
  options: ["announcements", "options"] as const,
  reach: (audience: Audience) => ["announcements", "reach", audience] as const,
};

const path = (id: string) => `/announcements/${encodeURIComponent(id)}`;

export async function getAnnouncements(
  status: ListStatus,
  signal?: AbortSignal,
): Promise<AnnouncementList> {
  return parseAs(schemas.AnnouncementList)(
    await request(`/announcements${status === "expired" ? "?status=expired" : ""}`, { signal }),
  );
}

export async function getAnnouncement(id: string, signal?: AbortSignal): Promise<Announcement> {
  return parseAs(schemas.Announcement)(await request(path(id), { signal }));
}

export async function getUnreadAnnouncements(signal?: AbortSignal): Promise<number> {
  return parseAs(schemas.AnnouncementUnread)(
    await request("/announcements/unread-count", { signal }),
  ).unread;
}

export async function getAnnouncementOptions(signal?: AbortSignal): Promise<AnnouncementOptions> {
  return parseAs(schemas.AnnouncementOptions)(await request("/announcements/options", { signal }));
}

export async function getReach(
  audience: Audience,
  signal?: AbortSignal,
): Promise<AnnouncementReach> {
  return parseAs(schemas.AnnouncementReach)(
    await request("/announcements/reach", {
      ...jsonBody("POST", { audience }),
      signal,
      invalidate: false,
    }),
  );
}

export async function createAnnouncement(
  input: NewAnnouncement,
): Promise<{ id: string; recipients: number }> {
  return parseAs(schemas.AnnouncementCreated)(
    await request("/announcements", jsonBody("POST", input)),
  );
}

export async function updateAnnouncement(id: string, patch: AnnouncementPatch): Promise<void> {
  await request(path(id), jsonBody("PATCH", patch));
}

export async function getDeletion(id: string): Promise<AnnouncementDeletion> {
  return parseAs(schemas.AnnouncementDeletion)(await request(`${path(id)}/deletion`));
}

export async function deleteAnnouncement(id: string): Promise<void> {
  await request(path(id), {
    method: "DELETE",
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
}

export async function markAnnouncementRead(id: string): Promise<void> {
  await request(`${path(id)}/read`, {
    method: "POST",
    headers: { "X-Requested-With": "XMLHttpRequest" },
    invalidate: false,
  });
}

export async function markAllAnnouncementsRead(): Promise<number> {
  return parseAs(schemas.AnnouncementsMarked)(
    await request("/announcements/read-all", {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    }),
  ).marked;
}
