import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

/** What deleting an app takes with it, as GET /admin/apps/{id}/deletion answers. */
export type AppDeletion = components["schemas"]["AppDeletion"];

const parseAppDeletion = parseAs(schemas.AppDeletion);

/** The impact of deleting an app; nothing changes. */
export async function getAppDeletion(id: string): Promise<AppDeletion> {
  return parseAppDeletion(await request(`/admin/apps/${encodeURIComponent(id)}/deletion`));
}

/** Deletes the app with everything the preview listed. Never refused. */
export async function deleteApp(id: string): Promise<{ removalPending: boolean }> {
  const { removalPending } = parseAs(schemas.AppDeleted)(
    await request(`/admin/apps/${encodeURIComponent(id)}/delete`, jsonBody("POST", {})),
  );
  return { removalPending };
}

/**
 * The preview in the words of the deletion review: what goes, what stays, and whether to ask
 * for the hold step. First-party apps (any warning) always take it, as does anything that
 * deletes sign-in credentials or a served route; a plain bookmark is one confirmation.
 */
export function appDeletionLines(preview: AppDeletion) {
  const { app } = preview;
  const removed = [`應用「${app.name}」（${app.slug}）`];
  const kept: string[] = [];
  if (preview.route)
    removed.push(
      preview.route.served
        ? `自架服務 ${preview.route.hostname}，立即從閘道移除`
        : `自架服務 ${preview.route.hostname}`,
    );
  if (preview.sso)
    removed.push(`${preview.sso.protocol} 設定與憑證，之後無法再用 Keyway 登入這個應用`);
  const extras = [
    preview.links && `${preview.links} 個額外網址`,
    preview.accessRoles && `${preview.accessRoles} 個登入角色設定`,
    preview.directoryRoles && `${preview.directoryRoles} 個顯示角色設定`,
    preview.preferences && `${preview.preferences} 位成員的個人排序與釘選`,
    preview.icon && "上傳的圖示",
  ].filter((line): line is string => Boolean(line));
  removed.push(...extras);
  if (preview.linkedSignIn)
    kept.push(`單一登入「${preview.linkedSignIn.name}」：變回應用目錄裡的獨立應用`);
  if (preview.signInFor)
    kept.push(`自架服務 ${preview.signInFor.hostname}：保留，改為不附加單一登入`);
  const hold =
    preview.warnings.length > 0 || preview.sso !== null || Boolean(preview.route?.served);
  return { removed, kept, hold };
}
