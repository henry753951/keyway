import {
  Bell,
  Compass,
  Ellipsis,
  EllipsisVertical,
  MonitorDown,
  Plus,
  Share,
  SquarePlus,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { browserToOpen, type Device, type InstallStep } from "./model";

/** An icon as it looks in the browser's own toolbar, inside a step's sentence. */
function Glyph({ icon: Icon, label }: { icon: LucideIcon; label?: string }) {
  return (
    <span className="mx-0.5 inline-flex -translate-y-px items-center gap-1 rounded-md bg-foreground/[0.06] px-1.5 py-0.5 align-middle text-[13px] font-medium text-foreground">
      <Icon className="size-[15px]" aria-hidden />
      {label}
    </span>
  );
}

/**
 * Numbered steps with the browser's own icons, left-aligned under the ceremony's sentence. The
 * numbers are the list's own (an <ol>), so screen readers count them too.
 */
export function HowTo({ steps, label }: { steps: ReactNode[]; label: string }) {
  return (
    <ol aria-label={label} className="mx-auto grid w-full max-w-sm gap-3 text-left">
      {steps.map((step, index) => (
        // Fixed per screen; the order never changes while shown.
        // oxlint-disable-next-line react/no-array-index-key
        <li key={index} className="flex items-start gap-3.5">
          <span
            aria-hidden
            className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/12 text-[13px] font-semibold text-primary tabular-nums"
          >
            {index + 1}
          </span>
          <span className="min-w-0 flex-1 pt-0.5 text-[15.5px] leading-[1.7] break-keep wrap-anywhere">
            {step}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Step 1's instructions for this device, or nothing when the browser's 安裝 button does it. */
export function installSteps(install: InstallStep, device: Device): ReactNode[] {
  switch (install) {
    case "ios":
      return [
        device.browser === "safari" ? (
          <>
            點工具列的 <Glyph icon={Share} />
            ，沒看到就先點 <Glyph icon={Ellipsis} />
          </>
        ) : (
          <>
            點網址列旁的 <Glyph icon={Share} />
          </>
        ),
        <>
          選 <Glyph icon={SquarePlus} label="加入主畫面" />
        </>,
        <>點「新增」，再從主畫面開啟 Keyway</>,
      ];
    case "android-menu":
      return [
        <>
          點右上角的 <Glyph icon={EllipsisVertical} />
        </>,
        <>
          選 <Glyph icon={Plus} label="安裝應用程式" /> 或「加到主畫面」
        </>,
        <>依提示確認</>,
      ];
    case "desktop-menu":
      return [
        <>
          點網址列右側的 <Glyph icon={MonitorDown} />
        </>,
        <>
          沒看到就從 <Glyph icon={device.browser === "edge" ? Ellipsis : EllipsisVertical} />{" "}
          選單找「安裝」
        </>,
        <>依提示確認</>,
      ];
    case "mac-safari":
      return [<>點選單列的「檔案」</>, <>選「加入 Dock」</>, <>點「加入」</>];
    case "open-in-browser":
      return [
        <>
          點畫面角落的 <Glyph icon={Ellipsis} /> 或 <Glyph icon={Share} />
        </>,
        <>
          選 <Glyph icon={Compass} label={`用 ${browserToOpen(device)} 開啟`} /> 或「用瀏覽器開啟」
        </>,
        <>或複製連結，貼到 {browserToOpen(device)}</>,
      ];
    default:
      return [];
  }
}

/** The step's visual: the app's icon, with what this step adds to it. */
export function SetupHero({ badge }: { badge: "install" | "push" | "browser" }) {
  const Icon = badge === "install" ? Plus : badge === "push" ? Bell : Compass;
  return (
    <span aria-hidden className="relative inline-block">
      <img
        src="/app/icon-192.png"
        alt=""
        className="size-20 rounded-[22px] shadow-[0_10px_30px_-12px] shadow-foreground/30"
      />
      <span className="absolute -right-2.5 -bottom-2.5 grid size-9 place-items-center rounded-full bg-primary text-primary-foreground ring-4 ring-background">
        <Icon className="size-[18px]" strokeWidth={2.2} />
      </span>
    </span>
  );
}
