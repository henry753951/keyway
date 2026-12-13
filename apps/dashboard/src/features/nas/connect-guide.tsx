import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CopyLine } from "./copy-button";
import {
  connectHint,
  connectSteps,
  desktopOsLabels,
  parseSmbPath,
  visitorDesktopOs,
  type DesktopOs,
} from "./smb";

const systems = Object.keys(desktopOsLabels) as DesktopOs[];

/**
 * The SMB address for the visitor's system, with tabs for the others. `children` are rows
 * that apply to every system (user name, password), placed in the same list.
 */
export function ConnectGuide({
  smbPath,
  username,
  initialOs,
  children,
}: {
  smbPath: string;
  username: string;
  initialOs?: DesktopOs;
  children?: ReactNode;
}) {
  const [os, setOs] = useState<DesktopOs>(() => initialOs ?? visitorDesktopOs());
  const id = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const target = parseSmbPath(smbPath);
  const steps = target
    ? connectSteps(os, target, username)
    : [{ label: "網路位置", value: smbPath }];

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = systems.indexOf(os);
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % systems.length
        : event.key === "ArrowLeft"
          ? (index + systems.length - 1) % systems.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? systems.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    setOs(systems[next]!);
    tabs.current[next]?.focus();
  }

  return (
    <div>
      <div role="tablist" aria-label="電腦的作業系統" className="mb-2 flex gap-1">
        {systems.map((system, index) => {
          const selected = system === os;
          return (
            <button
              key={system}
              ref={(element) => {
                tabs.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`${id}-${system}`}
              aria-selected={selected}
              aria-controls={`${id}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setOs(system)}
              onKeyDown={onKeyDown}
              className={cn(
                "h-9 rounded-full px-4 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none pointer-coarse:h-10",
                selected
                  ? "bg-primary font-medium text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {desktopOsLabels[system]}
            </button>
          );
        })}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${os}`}>
        <p className="mb-3 px-1 text-[13px] leading-relaxed text-muted-foreground">
          {connectHint[os]}
        </p>
        <div className="overflow-hidden group-surface bg-card py-1">
          <ul>
            {steps.map((step) => (
              <CopyLine key={step.label} label={step.label} value={step.value} />
            ))}
            <CopyLine label="使用者名稱" value={username} />
          </ul>
          {children}
        </div>
      </div>
    </div>
  );
}
