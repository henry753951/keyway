import { z } from "zod";

/**
 * Alertmanager's webhook payload, version 4
 * (https://prometheus.io/docs/alerting/latest/configuration/#webhook_config). Every field
 * Keyway reads is type- and size-checked; unknown fields are dropped, so a newer Alertmanager
 * that adds one still delivers.
 */

/** Request body cap for this path; Alertmanager's `max_alerts` keeps a group well below it. */
export const ALERT_BODY_LIMIT = 256 * 1024;
export const MAX_ALERTS = 200;

const labelName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/);
const labels = z
  .record(labelName, z.string().max(1024))
  .refine((value) => Object.keys(value).length <= 50, "too many labels");
const annotations = z
  .record(labelName, z.string().max(4096))
  .refine((value) => Object.keys(value).length <= 30, "too many annotations");
const time = z.iso.datetime({ offset: true });

export const alertSchema = z.object({
  status: z.enum(["firing", "resolved"]),
  labels: labels.refine((value) => Boolean(value.alertname), "alertname is required"),
  annotations: annotations.default({}),
  startsAt: time,
  /** Zero time (0001-01-01T00:00:00Z) while firing without a known end. */
  endsAt: time.optional(),
  generatorURL: z.string().max(2048).optional(),
  fingerprint: z.string().regex(/^[0-9a-f]{1,64}$/),
});
export type Alert = z.infer<typeof alertSchema>;

export const webhookSchema = z.object({
  version: z.literal("4"),
  groupKey: z.string().min(1).max(2048),
  truncatedAlerts: z.number().int().min(0).max(1_000_000).default(0),
  status: z.enum(["firing", "resolved"]),
  receiver: z.string().max(200),
  groupLabels: labels.default({}),
  commonLabels: labels.default({}),
  commonAnnotations: annotations.default({}),
  externalURL: z.string().max(2048).optional(),
  alerts: z.array(alertSchema).min(1).max(MAX_ALERTS),
});
export type Webhook = z.infer<typeof webhookSchema>;

/** Severities that reach people; anything else (none, info) is accepted and ignored. */
export const notifiedSeverities = ["critical", "warning"] as const;
export type Severity = (typeof notifiedSeverities)[number];
export const severityOf = (alert: Alert): Severity | null =>
  (notifiedSeverities as readonly string[]).includes(alert.labels.severity ?? "")
    ? (alert.labels.severity as Severity)
    : null;
