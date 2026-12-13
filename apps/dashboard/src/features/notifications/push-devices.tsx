import { OverlaySession, type OverlayControl } from "@/ui/overlay-session";
import { BellRing, Monitor, MoreHorizontal, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { FieldRow, InsetGroup, insetControl, Row } from "@/components/inset-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { renameDevice, testDevice, type NotificationSettings, type PushDevice } from "./client";
import {
  currentSubscription,
  enablePushHere,
  pushState,
  PushPermissionError,
  removePushDevice,
  type PushState,
} from "./push";

const isPhone = (label: string) => /iPhone|iPad|Android/.test(label);

/** What this browser can do, in one sentence. */
const stateText: Record<Exclude<PushState, "prompt" | "granted">, string> = {
  unsupported: "這個瀏覽器不支援推播通知。",
  "install-first": "先用 Safari 的「分享 › 加入主畫面」安裝，再從主畫面開啟。",
  denied: "這個瀏覽器封鎖了通知，請在網站設定允許後再試。",
};

/** Push for this browser, and every device that receives this account's push. */
export function PushDevices({
  settings,
  onChanged,
}: {
  settings: NotificationSettings;
  onChanged: () => void;
}) {
  const [state, setState] = useState<PushState>(() => pushState());
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<PushDevice | null>(null);
  const [removing, setRemoving] = useState<PushDevice | null>(null);
  const publicKey = settings.push.publicKey;

  useEffect(() => {
    let current = true;
    void currentSubscription()
      .then((subscription) => current && setHere(subscription?.endpoint ?? null))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [settings.devices]);
  const thisDevice = settings.devices.find((device) => device.endpoint === here) ?? null;

  async function enable() {
    if (!publicKey) return;
    setBusy(true);
    try {
      await enablePushHere(publicKey);
      setHere((await currentSubscription())?.endpoint ?? null);
      toast.success("這個裝置已開啟推播。");
      onChanged();
    } catch (failure) {
      if (failure instanceof PushPermissionError) setState(pushState());
      else toast.error(errorMessage(failure, "暫時無法開啟推播，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  }

  async function test(device: PushDevice) {
    try {
      await testDevice(device.id);
      toast.success(`已送出測試通知到 ${device.label}。`);
    } catch (failure) {
      toast.error(errorMessage(failure, "測試通知沒有送出。"));
      onChanged();
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      await removePushDevice(removing.id, removing.endpoint);
      if (removing.endpoint === here) setHere(null);
      onChanged();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法移除這個裝置。"));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  const enableRow =
    publicKey && (state === "prompt" || state === "granted") && !thisDevice ? (
      <Row
        icon={BellRing}
        label="在這個裝置開啟推播"
        action
        busy={busy}
        onClick={() => void enable()}
      />
    ) : null;
  return (
    <>
      <InsetGroup
        caption="推播裝置"
        footnote={
          !publicKey
            ? "伺服器沒有設定推播，暫時只有站內通知。"
            : state === "prompt" || state === "granted"
              ? undefined
              : stateText[state]
        }
      >
        {settings.devices.map((device) => {
          const Icon = isPhone(device.label) ? Smartphone : Monitor;
          return (
            <Row
              key={device.id}
              icon={Icon}
              label={device.label}
              detail={
                device.failing
                  ? "最近送不到"
                  : device.lastSuccessAt
                    ? `上次送達 ${formatShortDate(device.lastSuccessAt)}`
                    : `${formatShortDate(device.createdAt)} 加入`
              }
              value={device.endpoint === here ? "這個裝置" : undefined}
              trailing={
                <DropdownMenu>
                  <DropdownMenuTrigger
                    aria-label={`${device.label} 的操作`}
                    className="-mr-2 grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted data-[state=open]:bg-muted"
                  >
                    <MoreHorizontal className="size-5" aria-hidden />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => void test(device)}>
                      送測試通知
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setRenaming(device)}>改名</DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(device)}>
                      移除
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          );
        })}
        {enableRow}
        {settings.devices.length === 0 && !enableRow && <Row label="沒有裝置" disabled />}
      </InsetGroup>
      <OverlaySession value={renaming}>
        {(renaming, control) => (
          <RenameSheet
            control={control}
            device={renaming}
            onClose={() => setRenaming(null)}
            onSaved={() => {
              setRenaming(null);
              onChanged();
            }}
          />
        )}
      </OverlaySession>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        destructive
        busy={busy}
        onConfirm={() => void remove()}
        title="移除這個裝置？"
        description={
          removing?.endpoint === here
            ? "這個瀏覽器不會再收到推播，之後可以再開啟。"
            : "該裝置不會再收到推播；要再收到，需在該裝置上重新開啟。"
        }
        confirmLabel="移除"
      />
    </>
  );
}

function RenameSheet({
  control,
  device,
  onClose,
  onSaved,
}: {
  control: OverlayControl;
  device: PushDevice;
  onClose: () => void;
  onSaved: () => void;
}) {
  // Keyed by the device, so each opening starts from its current name.
  const [label, setLabel] = useState(device.label ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    try {
      await renameDevice(device.id, label.trim());
      onSaved();
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法改名。"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <EditSheet
      {...control}
      onOpenChange={(open) => !open && onClose()}
      title="裝置名稱"
      submitLabel="儲存"
      busy={busy}
      disabled={!label.trim()}
      error={error}
      onSubmit={() => void save()}
    >
      <InsetGroup inset label="裝置名稱">
        <FieldRow id="device-label" label="名稱">
          <Input
            id="device-label"
            value={label}
            maxLength={100}
            autoComplete="off"
            onChange={(event) => setLabel(event.target.value)}
            className={insetControl}
          />
        </FieldRow>
      </InsetGroup>
    </EditSheet>
  );
}
