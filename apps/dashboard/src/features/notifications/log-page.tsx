import { NotificationLogPage } from "./log-view";

/** 管理主控台 › 通知紀錄: every notification of the last 30 days and how each channel ended. */
export function AdminNotificationLogPage() {
  return <NotificationLogPage scope="all" />;
}
