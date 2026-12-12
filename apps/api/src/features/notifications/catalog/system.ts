import { z } from "zod";
import { defineTopic } from "../topics.ts";
import { code, label, shortText } from "./format.ts";

/** 系統告警（管理員） topics. Every export is a topic; the catalog collects them all. */

export const nasSyncError = defineTopic({
  key: "system.nas_sync_error",
  category: "system",
  data: z.object({ username: label, errorCode: code }),
  url: () => "/admin/nas",
  render: (data) => ({
    title: "NAS 同步錯誤",
    body: `NAS 帳號 ${data.username} 連續同步失敗（${data.errorCode}），系統會繼續重試。`,
  }),
});

export const inventoryFailed = defineTopic({
  key: "system.inventory_failed",
  category: "system",
  data: z.object({ provider: z.enum(["github"]), errorCode: code }),
  url: () => "/admin/sync",
  render: (data) => ({
    title: "GitHub 同步失敗",
    body: `重試後仍無法完成同步（${data.errorCode}），目前顯示上次成功的資料。`,
  }),
});

export const gatewayAgentUnhealthy = defineTopic({
  key: "system.gateway_agent_unhealthy",
  category: "system",
  data: z.object({ agentId: z.string().max(64), error: shortText }),
  url: () => "/admin/routes",
  render: (data) => ({
    title: "應用閘道回報異常",
    body: `閘道 ${data.agentId} 連續回報錯誤：${data.error}`,
  }),
});

export const backgroundJobFailing = defineTopic({
  key: "system.background_job_failing",
  category: "system",
  data: z.object({ job: z.enum(["retention"]) }),
  url: () => "/admin/system",
  render: () => ({
    title: "背景工作持續失敗",
    body: "資料保留清理已連續失敗數次，舊紀錄暫時不會被移除。",
  }),
});

export const deliveryFailing = defineTopic({
  key: "system.delivery_failing",
  category: "system",
  data: z.object({ channel: z.enum(["PUSH"]) }),
  url: () => "/admin/system",
  render: () => ({
    title: "推播持續送出失敗",
    body: "有通知重試超過一天仍未送出，已放棄。請檢查推播設定。",
  }),
});

export { systemAlert } from "../../alerts/topic.ts";
