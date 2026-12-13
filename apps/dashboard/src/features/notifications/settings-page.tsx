import { ViewTransition } from "@/components/view-transition";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { History, Moon } from "lucide-react";
import { FieldRow, InsetGroup, ToggleRow } from "@/components/inset-group";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import {
  getNotificationSettings,
  notificationSettingsKey,
  saveNotificationSettings,
  type CategoryRow,
  type Channel,
  type NotificationSettings,
  type QuietHours,
} from "./client";
import { NavigationRow, Section } from "@/ui/list";
import { useNestedPages } from "@/lib/nested-pages";
import { NotificationLogPage } from "./log-view";
import { PushDevices } from "./push-devices";

export const settingsKey = notificationSettingsKey;

const columns: { channel: Channel; label: string }[] = [
  { channel: "inbox", label: "站內" },
  { channel: "push", label: "推播" },
];

/** Every half hour; the API accepts 15-minute steps. */
const times = Array.from({ length: 48 }, (_, index) => index * 30);
const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Taipei";

/** 個人資料 › 通知設定 (a tab of the account section): which channels each kind of notification uses, quiet hours and devices. */
const historyPath = "/account/notifications/history";
const parseView = (pathname: string) => pathname.replace(/\/+$/, "") === historyPath;
const viewPath = (history: boolean) => (history ? historyPath : "/account/notifications");

export function NotificationSettingsPage() {
  const { view, go } = useNestedPages(parseView, viewPath);
  return (
    <ViewTransition viewKey={viewPath(view)} depth={view ? 1 : 0}>
      {view ? <NotificationLogPage scope="mine" /> : <Settings openHistory={() => go(true)} />}
    </ViewTransition>
  );
}

function Settings({ openHistory }: { openHistory: () => void }) {
  const queryClient = useQueryClient();
  const [settings, reload] = useResource(getNotificationSettings, settingsKey, false, true);
  // The one row being saved ("category:channel" or "quiet"); the other rows stay usable.
  const [saving, setSaving] = useState<string | null>(null);

  async function save(key: string, input: Parameters<typeof saveNotificationSettings>[0]) {
    setSaving(key);
    try {
      queryClient.setQueryData(settingsKey, await saveNotificationSettings(input));
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法儲存通知設定。"));
    } finally {
      setSaving((current) => (current === key ? null : current));
    }
  }

  return (
    <>
      {settings.status !== "ready" ? (
        <PageState
          status={settings.status}
          message={settings.status === "error" ? settings.message : undefined}
          onRetry={reload}
          skeleton={<ListSkeleton rows={4} />}
        />
      ) : (
        <>
          <Section label="紀錄">
            <NavigationRow
              icon={History}
              title="通知紀錄"
              href={historyPath}
              onNavigate={openHistory}
            />
          </Section>
          <Matrix
            settings={settings.value}
            saving={saving}
            onChange={(row, channel, enabled) =>
              void save(`${row.category}:${channel}`, {
                preferences: [{ category: row.category, channel, enabled }],
              })
            }
          />
          <Quiet
            value={settings.value.quietHours}
            saving={saving === "quiet"}
            onChange={(quietHours) => void save("quiet", { quietHours })}
          />
          <PushDevices
            settings={settings.value}
            onChanged={() => void queryClient.invalidateQueries({ queryKey: settingsKey })}
          />
        </>
      )}
    </>
  );
}

function Matrix({
  settings,
  saving,
  onChange,
}: {
  settings: NotificationSettings;
  /** The row being saved, if any: only its switch waits. */
  saving: string | null;
  onChange: (row: CategoryRow, channel: Channel, enabled: boolean) => void;
}) {
  return (
    <InsetGroup
      caption="通知方式"
      info={[
        "站內通知會出現在鈴鐺裡。",
        ...settings.categories.map((row) => `${row.label}：${row.hint}。`),
      ].join(" ")}
    >
      <li>
        <table className="w-full">
          <caption className="sr-only">每一類通知的接收方式</caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="px-4 pt-3 pb-1 text-left text-[13px] font-normal text-muted-foreground"
              >
                類別
              </th>
              {columns.map((column) => (
                <th
                  key={column.channel}
                  scope="col"
                  className="w-14 pt-3 pb-1 text-center text-[13px] font-normal text-muted-foreground last:pr-2 sm:w-16"
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {settings.categories.map((row) => (
              <tr key={row.category} className="[&+&>*]:border-t [&+&>*]:border-border/80">
                <th scope="row" className="min-h-12 py-3 pl-4 text-left text-[15px] font-normal">
                  {row.label}
                </th>
                {columns.map((column) => {
                  const required = row.required.includes(column.channel);
                  // Not offered at all in this category.
                  if (row.unavailable.includes(column.channel))
                    return (
                      <td
                        key={column.channel}
                        className="py-3 text-center align-middle text-muted-foreground last:pr-2"
                      >
                        <span aria-hidden>–</span>
                        <span className="sr-only">{`${row.label}不提供${column.label}`}</span>
                      </td>
                    );
                  const busy = saving === `${row.category}:${column.channel}`;
                  return (
                    <td key={column.channel} className="py-3 text-center align-middle last:pr-2">
                      <Switch
                        aria-label={`${row.label}：${column.label}${required ? "（不能關閉）" : ""}`}
                        checked={row.channels[column.channel]}
                        aria-busy={busy || undefined}
                        disabled={required || busy}
                        onCheckedChange={(enabled) => onChange(row, column.channel, enabled)}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </li>
    </InsetGroup>
  );
}

function Quiet({
  value,
  saving,
  onChange,
}: {
  value: QuietHours | null;
  saving: boolean;
  onChange: (value: QuietHours | null) => void;
}) {
  const zone = value?.timeZone ?? browserZone();
  const set = (patch: Partial<QuietHours>) =>
    onChange({ start: 22 * 60, end: 7 * 60, ...value, timeZone: zone, ...patch });
  return (
    <InsetGroup
      caption="勿擾時段"
      info="這段時間的推播會延到結束後才送出。"
      footnote={value ? `時區 ${zone}` : undefined}
    >
      <ToggleRow
        icon={Moon}
        label="勿擾時段"
        checked={value !== null}
        busy={saving}
        onChange={(on) => (on ? set({}) : onChange(null))}
      />
      {value && (
        <>
          <FieldRow label="開始">
            <TimeSelect
              label="開始"
              value={value.start}
              disabled={saving}
              exclude={value.end}
              onChange={(start) => set({ start })}
            />
          </FieldRow>
          <FieldRow label="結束">
            <TimeSelect
              label="結束"
              value={value.end}
              disabled={saving}
              exclude={value.start}
              onChange={(end) => set({ end })}
            />
          </FieldRow>
        </>
      )}
    </InsetGroup>
  );
}

function TimeSelect({
  label,
  value,
  exclude,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  exclude: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  // A saved 15-minute value stays selectable even though the list is half-hourly.
  const options = times.includes(value) ? times : [...times, value].sort((a, b) => a - b);
  return (
    <Select
      value={String(value)}
      disabled={disabled}
      onValueChange={(next) => onChange(Number(next))}
    >
      <SelectTrigger
        aria-label={label}
        className="ml-auto w-28 justify-end gap-1.5 border-0 bg-transparent px-0 text-[15px] shadow-none focus-visible:ring-0 dark:bg-transparent"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options
          .filter((minutes) => minutes !== exclude)
          .map((minutes) => (
            <SelectItem key={minutes} value={String(minutes)}>
              {clock(minutes)}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}
