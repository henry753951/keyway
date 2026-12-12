/** How to reach the personal SMB share from each desktop system. */
export type DesktopOs = "windows" | "macos" | "linux";

export const desktopOsLabels: Record<DesktopOs, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};

/**
 * The visitor's desktop system, from User-Agent Client Hints when the browser has them and
 * the User-Agent string otherwise; Windows when neither says (most lab machines).
 */
export function detectDesktopOs(userAgent: string, platform?: string): DesktopOs {
  const hint = `${platform ?? ""} ${userAgent}`.toLowerCase();
  if (/mac|iphone|ipad/.test(hint)) return "macos";
  if (/linux|x11|ubuntu|cros|android/.test(hint) && !/windows/.test(hint)) return "linux";
  return "windows";
}

/** Reads navigator once; outside a browser (tests, server render) it is Windows. */
export function visitorDesktopOs(): DesktopOs {
  if (typeof navigator === "undefined") return "windows";
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return detectDesktopOs(navigator.userAgent, data?.platform);
}

/** Splits a UNC path such as \\10.0.0.46\home; null for anything else. */
export function parseSmbPath(path: string): { host: string; share: string } | null {
  const match = /^\\\\([^\\/]+)\\([^\\/]+)\\?$/.exec(path.trim());
  return match ? { host: match[1]!, share: match[2]! } : null;
}

export type ConnectStep = { label: string; value: string };

/** The address and, on Linux, the command to mount it, with the real host, share and user. */
export function connectSteps(
  os: DesktopOs,
  target: { host: string; share: string },
  username: string,
): ConnectStep[] {
  const { host, share } = target;
  const url = `smb://${host}/${share}`;
  if (os === "windows") return [{ label: "網路位置", value: `\\\\${host}\\${share}` }];
  if (os === "macos") return [{ label: "伺服器位址", value: url }];
  return [
    { label: "伺服器位址", value: url },
    {
      label: "終端機掛載",
      value: `sudo mkdir -p /mnt/nas && sudo mount -t cifs //${host}/${share} /mnt/nas -o username=${username},uid=$(id -u),gid=$(id -g)`,
    },
  ];
}

/** One short line on where to paste the address. */
export const connectHint: Record<DesktopOs, string> = {
  windows: "在檔案總管的網址列貼上；要固定成磁碟機，按右鍵「本機」→「連線網路磁碟機」。",
  macos: "在 Finder 按 ⌘K（前往 → 連接伺服器），貼上後按「連接」。",
  linux: "在「檔案」→「其他位置」最下方的「連接伺服器」貼上；或用指令掛載（需 cifs-utils）。",
};

/**
 * The share's address as the visitor's system takes it: `\\host\share` in 檔案總管, `smb://host/share`
 * in Finder and Linux file managers. Mounting steps are in ConnectGuide, in 說明.
 */
export function smbAddress(os: DesktopOs, target: { host: string; share: string }): string {
  return os === "windows"
    ? `\\\\${target.host}\\${target.share}`
    : `smb://${target.host}/${target.share}`;
}
