import { useDelayedPending } from "@/ui/loading";
import { useQueryClient } from "@tanstack/react-query";
import {
  AppWindow,
  Bell,
  Check,
  ChevronDown,
  Compass,
  ExternalLink,
  KeyRound,
  Link2,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { startOAuth, startTotpSetup } from "@/api/client";
import type { ProviderKey, TotpSetup } from "@/api/contract";
import { providerLabel } from "@/components/provider-icons";
import { Button } from "@/ui/button";
import { TotpSetupFlow } from "@/features/account/components/totp-setup";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { BLOCKED_TEXT, useProviderHop } from "@/features/auth/lib/use-provider-hop";
import { browserToOpen, deniedHelp } from "@/features/device-setup/model";
import { HowTo, installSteps } from "@/features/device-setup/how-to";
import { promptInstall } from "@/features/device-setup/store";
import { notificationSettingsKey, testDevice } from "@/features/notifications/client";
import { enablePushHere, PushPermissionError } from "@/features/notifications/push";
import { TourLink } from "@/features/tours";
import { useOfferedTours } from "@/features/tours/store";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/ui/lib/utils";
import { groupTitles, nextItem, type GroupId, type Item, type ItemId } from "./model";
import { closeGettingStarted } from "./store";
import type { GettingStarted } from "./use-getting-started";
import { CeremonyOverlay, CloseButton, dialogTitle } from "@/ui/full-screen";

/**
 * 開始使用 (2026-12-06): a full-screen overview, grouped like Settings, each item done in place.
 * Not a sequence: leave with 稍後 (or Esc) at any time; the home card and the account menu open
 * it again. Finished items turn into a check.
 */
export function GettingStartedScreen({ setup }: { setup: GettingStarted }) {
  const [busy, setBusy] = useState(false);
  function close() {
    if (busy) return;
    if (!setup.progress.pending && !setup.failed && setup.progress.left === 0)
      setup.record("completed");
    closeGettingStarted();
  }
  return (
    <CeremonyOverlay open={setup.open} busy={busy} onCancel={close}>
      <Overview setup={setup} busy={busy} setBusy={setBusy} onClose={close} />
    </CeremonyOverlay>
  );
}

const icons: Record<ItemId, LucideIcon> = {
  passkey: KeyRound,
  mfa: ShieldCheck,
  linked: Link2,
  browser: ExternalLink,
  install: AppWindow,
  push: Bell,
};

function Overview({
  setup,
  busy,
  setBusy,
  onClose,
}: {
  onClose: () => void;
  setup: GettingStarted;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const { items, progress } = setup;
  const [open, setOpen] = useState<ItemId | "tours" | null>(null);
  const all = !setup.failed && !progress.pending && progress.left === 0;
  const groups = (Object.keys(groupTitles) as GroupId[])
    .map((group) => ({ group, items: items.filter((item) => item.group === group) }))
    .filter((entry) => entry.items.length > 0);
  const toggle = (id: ItemId | "tours") => setOpen((current) => (current === id ? null : id));
  const next = nextItem(items);
  const offered = useOfferedTours();
  // Opening reads the heading first (a screen reader announces where it is), then Tab goes on.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  return (
    <div className="min-h-full pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <CloseButton label={all ? "完成" : "稍後"} onClick={onClose} />
      <div className="mx-auto w-full max-w-xl px-4 pt-[calc(3.5rem+env(safe-area-inset-top))] sm:px-6">
        {dialogTitle(
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-[32px] leading-tight font-bold tracking-tight outline-none sm:text-[40px]"
          >
            開始使用
          </h1>,
        )}
        <p className="mt-1 text-[16px] text-muted-foreground">
          {all ? "都設定好了。" : "選一項設定，隨時可以稍後繼續。"}
        </p>
        <ProgressBar done={progress.done} total={progress.total} />

        {groups.map(({ group, items: groupItems }) => (
          <section key={group} aria-labelledby={`gs-${group}`} className="mt-8">
            <h2
              id={`gs-${group}`}
              className="mb-2 px-4 text-[13px] font-medium text-muted-foreground sm:px-0"
            >
              {groupTitles[group]}
            </h2>
            <ul className="group-surface divide-y divide-border overflow-hidden bg-card">
              {groupItems.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  setup={setup}
                  expanded={open === item.id}
                  toggle={() => toggle(item.id)}
                  suggested={next?.id === item.id}
                  busy={busy}
                  setBusy={setBusy}
                />
              ))}
            </ul>
          </section>
        ))}

        {offered.length > 0 && (
          <section aria-labelledby="gs-tours" className="mt-8">
            <h2 id="gs-tours" className="sr-only">
              看看怎麼用
            </h2>
            <ul className="group-surface overflow-hidden bg-card">
              <li>
                <button
                  type="button"
                  aria-expanded={open === "tours"}
                  disabled={busy}
                  onClick={() => toggle("tours")}
                  className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-inset"
                >
                  <Tile icon={Compass} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[16px] font-medium">看看怎麼用</span>
                    <span className="block text-[14px] text-muted-foreground">
                      一步步帶你做一次
                    </span>
                  </span>
                  <ChevronDown
                    aria-hidden
                    className={cn(
                      "size-5 text-muted-foreground transition-transform motion-reduce:transition-none",
                      open === "tours" && "rotate-180",
                    )}
                  />
                </button>
                <Expand open={open === "tours"}>
                  <ul inert={busy} className="grid gap-1 px-4 pb-4">
                    {offered.map((tour) => (
                      <li
                        key={tour.id}
                        className="flex items-center gap-3 rounded-xl bg-muted/40 px-3 py-2.5"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] font-medium">{tour.title}</span>
                          <span className="block text-[13px] text-muted-foreground">
                            {tour.summary}
                          </span>
                        </span>
                        <TourLink
                          id={tour.id}
                          variant="ghost"
                          className="h-11 shrink-0 px-3"
                          onStart={closeGettingStarted}
                        >
                          開始<span className="sr-only">{tour.title}</span>
                        </TourLink>
                      </li>
                    ))}
                  </ul>
                </Expand>
              </li>
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function ProgressBar({ done, total }: { done: number; total: number }) {
  const reduced = useReducedMotion();
  const share = total ? done / total : 0;
  return (
    <div className="mt-5">
      <div
        role="progressbar"
        aria-label="設定進度"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="h-1.5 overflow-hidden rounded-full bg-foreground/10"
      >
        <m.div
          className="h-full origin-left rounded-full bg-primary"
          initial={false}
          animate={{ scaleX: share }}
          transition={reduced ? { duration: 0 } : { duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        />
      </div>
      <p className="mt-2 text-[13px] text-muted-foreground tabular-nums">
        已完成 {done}／{total}
      </p>
    </div>
  );
}

function Tile({ icon: Icon, done }: { icon: LucideIcon; done?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-[10px] transition-colors duration-300 motion-reduce:transition-none [&_svg]:size-[18px]",
        done ? "bg-success/14 text-success" : "bg-primary/12 text-primary",
      )}
    >
      <Icon />
    </span>
  );
}

/** Content below a row that opens in place (opacity and a short slide; none when reduced). */
function Expand({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <m.div
          initial={reduced ? false : { opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}

type RowCopy = {
  title: string;
  reason: string;
  doneText: string;
  /** The row's button; `expand` toggles the steps under the row. */
  action?: { label: string; run?: () => void | Promise<void>; expand?: boolean };
  /** What opens under the row. */
  below?: ReactNode;
};

function ItemRow({
  item,
  setup,
  expanded,
  toggle,
  suggested,
  busy,
  setBusy,
}: {
  item: Item;
  setup: GettingStarted;
  expanded: boolean;
  toggle: () => void;
  suggested: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const reduced = useReducedMotion();
  const reauth = useReauth();
  const hop = useProviderHop();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  // Presses are refused at once while a step runs (run() checks); the look changes only past
  // 300 ms, so a quick step never flashes 「新增中…」.
  const slowWorking = useDelayedPending(working);
  const slowBusy = useDelayedPending(busy);
  const [note, setNote] = useState("");
  const [totp, setTotp] = useState<TotpSetup | null>(null);
  const [copied, setCopied] = useState(false);
  const { device } = setup;
  const done = item.status === "done";
  const blocked = item.status === "blocked" || item.status === "unknown";

  async function run(work: () => Promise<void>) {
    if (working || busy) return;
    setWorking(true);
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法完成，請稍後再試。"));
    } finally {
      setWorking(false);
      setBusy(false);
    }
  }

  async function link(provider: ProviderKey) {
    setError("");
    const outcome = await hop(
      (popup) => reauth(() => startOAuth(provider, "link", undefined, popup)),
      {
        onIdle: () => setWorking(false),
        onResult: (result) => {
          setWorking(false);
          if (result?.kind === "linked") setup.reload.identities();
          else if (result?.kind === "error") setError(result.message);
        },
      },
    ).catch((failure: unknown) => {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, `暫時無法前往 ${providerLabel[provider]}，請稍後再試。`));
      return "failed" as const;
    });
    if (outcome === "blocked" || outcome === "failed") setWorking(false);
    if (outcome === "blocked") setError(BLOCKED_TEXT);
  }

  const app = browserToOpen(device.device);
  let copy: RowCopy;
  switch (item.id) {
    case "passkey":
      copy = {
        title: "新增 Passkey",
        reason: "使用這台裝置直接登入。",
        doneText: "已有 Passkey",
        action: {
          label: slowWorking ? "新增中…" : "新增",
          run: () =>
            run(async () => {
              try {
                await reauth(registerPasskey);
              } catch (failure) {
                if (failure instanceof ReauthCancelled) throw failure;
                throw new Error(passkeyError(failure));
              }
              setup.reload.passkeys();
            }),
        },
      };
      break;
    case "mfa":
      copy = {
        title: "雙重驗證",
        reason: "用驗證器 App 多一道保護。",
        doneText: "驗證器已開啟",
        action: totp
          ? undefined
          : {
              label: slowWorking ? "準備中…" : "設定",
              run: () =>
                run(async () => {
                  setTotp(await reauth(startTotpSetup));
                }),
            },
        below: totp && (
          <div className="px-4 pb-4">
            <TotpSetupFlow
              setup={totp}
              onCancel={() => setTotp(null)}
              onConfirmed={() => setup.reload.mfa()}
              onFinished={() => setTotp(null)}
              finishLabel="我已妥善保存"
            />
          </div>
        ),
      };
      break;
    case "linked":
      copy = {
        title:
          !done && setup.unlinked.length === 1
            ? "連結 " + providerLabel[setup.unlinked[0]!]
            : "連結帳號",
        reason:
          !done && setup.unlinked.includes("github") && setup.onboarding?.github?.invites
            ? "連結 GitHub 後將申請加入 " + setup.onboarding.github.organization + "。"
            : "之後也能用連結的帳號登入。",
        doneText: "已連結",
        action: { label: "連結", expand: true },
        below: (
          <div className="flex flex-wrap gap-2 px-4 pb-4">
            {setup.unlinked.map((provider) => (
              <Button
                key={provider}
                variant="outline"
                className="rounded-full"
                disabled={slowWorking}
                aria-disabled={working || undefined}
                onClick={() => {
                  if (working) return;
                  setWorking(true);
                  void link(provider);
                }}
              >
                連結 {providerLabel[provider]}
              </Button>
            ))}
          </div>
        ),
      };
      break;
    case "browser":
      copy = {
        title: `用 ${app} 開啟`,
        reason: `${device.device.inApp ?? "這個 App"} 內建的瀏覽器無法安裝或收通知。`,
        doneText: "",
        action: {
          label: copied ? "已複製" : "複製連結",
          run: async () => {
            try {
              await navigator.clipboard.writeText(window.location.origin);
              setCopied(true);
            } catch {
              setNote(window.location.origin);
            }
          },
        },
        below: (
          <div className="px-4 pb-4">
            <HowTo
              label={`用 ${app} 開啟的步驟`}
              steps={installSteps("open-in-browser", device.device)}
            />
          </div>
        ),
      };
      break;
    case "install":
      copy = {
        title: "加入主畫面",
        reason: blocked
          ? `先用 ${app} 開啟。`
          : device.device.platform === "ios"
            ? "通知只能從主畫面的 App 收到。"
            : device.device.platform === "android"
              ? "之後從主畫面開啟。"
              : "之後可從 Dock 或工作列開啟。",
        doneText: "已加入主畫面",
        action: blocked
          ? undefined
          : device.install === "prompt"
            ? { label: "安裝", run: () => run(async () => void (await promptInstall())) }
            : { label: "怎麼加入", expand: true },
        below: (
          <div className="px-4 pb-4">
            <HowTo label="加入主畫面的步驟" steps={installSteps(device.install, device.device)} />
          </div>
        ),
      };
      break;
    case "push":
      copy = {
        title: "開啟通知",
        reason: blocked
          ? device.install === "open-in-browser"
            ? `先用 ${app} 開啟。`
            : "先加入主畫面，再從那裡開啟。"
          : device.push === "denied"
            ? "通知已被封鎖。"
            : "有事需要你處理時馬上知道。",
        doneText: note || "已開啟",
        action: blocked
          ? undefined
          : device.push === "denied"
            ? { label: "怎麼允許", expand: true }
            : {
                label: slowWorking ? "開啟中…" : "開啟",
                run: () =>
                  run(async () => {
                    if (!device.publicKey) return;
                    try {
                      const id = await enablePushHere(device.publicKey);
                      const tested = await testDevice(id).then(
                        () => true,
                        () => false,
                      );
                      setNote(tested ? "已開啟，送出一則測試通知" : "已開啟");
                      await queryClient.invalidateQueries({ queryKey: notificationSettingsKey });
                    } catch (failure) {
                      if (failure instanceof PushPermissionError) device.recheckSupport();
                      else throw failure;
                    }
                  }),
              },
        below:
          device.push === "denied" ? (
            <div className="px-4 pb-4">
              <HowTo
                label="重新允許通知的步驟"
                steps={deniedHelp(device.device, device.standalone)}
              />
            </div>
          ) : undefined,
      };
      break;
  }

  // The authenticator's setup stays open past its confirmation: the recovery codes come last.
  const showBelow =
    (item.id === "mfa" && totp !== null) || (!done && Boolean(copy.below) && expanded);
  return (
    <li data-getting-started={item.id}>
      <div className="flex min-h-16 items-center gap-3 px-4 py-3">
        <Tile icon={icons[item.id]} done={done} />
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-medium">{copy.title}</span>
          <span
            className={cn(
              "block text-[14px]",
              blocked ? "text-muted-foreground/70" : "text-muted-foreground",
            )}
          >
            {done ? copy.doneText : copy.reason}
          </span>
          {error && (
            <span role="alert" className="mt-1 block text-[13px] text-destructive">
              {error}
            </span>
          )}
          {note && !done && item.id === "browser" && (
            <span className="mt-1 block text-[13px] break-all select-all">{note}</span>
          )}
        </span>
        <span className="grid min-w-16 shrink-0 justify-items-end">
          <AnimatePresence initial={false} mode="popLayout">
            {done ? (
              <m.span
                key="done"
                aria-hidden
                initial={reduced ? false : { scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={
                  reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 26 }
                }
                className="grid size-7 place-items-center rounded-full bg-success text-white"
              >
                <Check className="size-4" aria-hidden />
              </m.span>
            ) : item.status === "unknown" ? (
              <span className="text-sm text-muted-foreground">讀取中</span>
            ) : copy.action ? (
              <m.span
                key="action"
                exit={
                  reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.9 }
                }
              >
                <Button
                  size="sm"
                  variant={suggested ? "default" : "secondary"}
                  className="h-11 rounded-full px-4"
                  disabled={slowWorking || (slowBusy && !copy.action.expand)}
                  aria-disabled={working || (busy && !copy.action.expand) || undefined}
                  aria-expanded={copy.action.expand ? expanded : undefined}
                  onClick={() => {
                    if (working || (busy && !copy.action?.expand)) return;
                    if (copy.action?.expand) toggle();
                    else void copy.action?.run?.();
                  }}
                >
                  {copy.action.label}
                </Button>
              </m.span>
            ) : null}
          </AnimatePresence>
        </span>
      </div>
      <Expand open={showBelow}>{copy.below}</Expand>
    </li>
  );
}
