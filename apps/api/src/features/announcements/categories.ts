/** 公告's categories and their names (the dashboard has the same list). */
export const announcementCategories = [
  "UPDATE",
  "FEATURE",
  "NEW_APP",
  "MAINTENANCE",
  "REQUEST",
] as const;
export type AnnouncementCategoryKey = (typeof announcementCategories)[number];

export const categoryLabel: Record<AnnouncementCategoryKey, string> = {
  UPDATE: "更新",
  FEATURE: "新功能",
  NEW_APP: "新應用",
  MAINTENANCE: "維護",
  REQUEST: "請大家協助",
};
