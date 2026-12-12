/** The settings pages every app has, whatever its kind (see features/catalog/views). */
export const appSections = ["basics", "icon", "access", "listing", "maintenance"] as const;
export type AppSection = (typeof appSections)[number];
