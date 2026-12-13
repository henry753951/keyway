import { ViewTransition } from "@/components/view-transition";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { History, Moon } from "lucide-react";
import { FieldRow, NavigationRow, Section, ToggleRow } from "@/ui/list";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { useNestedPages } from "@/lib/nested-pages";
import { NotificationLogPage } from "./log-view";
import { PushDevices } from "./push-devices";

export const settingsKey = notificationSettingsKey;

const channels: { channel: Channel; label: string }[] = [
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
  // The API returns the whole settings document. Serialize writes so an earlier
  // response cannot overwrite a later change, but keep unrelated switches usable.
  const queue = useRef(Promise.resolve());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());

  function save(key: string, input: Parameters<typeof saveNotificationSettings>[0]) {
    setSaving((current) => new Set(current).add(key));
    queue.current = queue.current.then(async () => {
      try {
        queryClient.setQueryData(settingsKey, await saveNotificationSettings(input));
      } catch (failure) {
        toast.error(errorMessage(failure, "暫時無法儲存通知設定。"));
      } finally {
        setSaving((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
      }
    });
  }

  return (
    <PageState
      status={settings.status}
      message={settings.status === "error" ? settings.message : undefined}
      onRetry={reload}
      skeleton={<ListSkeleton variant="toggle" caption groups={3} rows={4} />}
    >
      {settings.status === "ready" && (
        <>
          <Section label="紀錄">
            <NavigationRow
              icon={History}
              title="通知紀錄"
              href={historyPath}
              onNavigate={openHistory}
            />
          </Section>
          <ChannelGroups
            settings={settings.value}
            saving={saving}
            onChange={(row, channel, enabled) =>
              save(`${row.category}:${channel}`, {
                preferences: [{ category: row.category, channel, enabled }],
              })
            }
          />
          <Quiet
            value={settings.value.quietHours}
            saving={saving.has("quiet")}
            onChange={(quietHours) => save("quiet", { quietHours })}
          />
          <PushDevices
            settings={settings.value}
            onChanged={() => void queryClient.invalidateQueries({ queryKey: settingsKey })}
          />
        </>
      )}
    </PageState>
  );
}

function ChannelGroups({
  settings,
  saving,
  onChange,
}: {
  settings: NotificationSettings;
  saving: ReadonlySet<string>;
  onChange: (row: CategoryRow, channel: Channel, enabled: boolean) => void;
}) {
  return channels.map(({ channel, label }) => {
    const rows = settings.categories.filter((row) => !row.unavailable.includes(channel));
    if (!rows.length) return null;
    const info =
      channel === "inbox"
        ? ["站內通知會出現在鈴鐺裡。", ...rows.map((row) => `${row.label}：${row.hint}。`)].join(
            " ",
          )
        : undefined;
    return (
      <Section key={channel} caption={label} info={info}>
        {rows.map((row) => {
          const locked = row.required.includes(channel);
          return (
            <ToggleRow
              key={row.category}
              label={
                <>
                  {row.label}
                  <span className="sr-only">：{label}</span>
                </>
              }
              detail={locked ? "不能關閉" : undefined}
              checked={row.channels[channel]}
              disabled={locked}
              busy={saving.has(`${row.category}:${channel}`)}
              onChange={(enabled) => onChange(row, channel, enabled)}
            />
          );
        })}
      </Section>
    );
  });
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
    <Section
      caption="勿擾時段"
      info="這段時間的推播會延到結束後才送出。"
      footer={value ? `時區 ${zone}` : undefined}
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
    </Section>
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
