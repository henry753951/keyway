import { isStandalone } from "./display-mode";

const appleMobile = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/**
 * Saves generated text as a file. An installed iPhone/iPad app has no downloads list: a
 * download there replaces the app window with the file and no way back, so it hands the file
 * to the share sheet (儲存到「檔案」, AirDrop…) instead. Elsewhere it downloads.
 */
export async function saveTextFile(name: string, text: string, type = "text/plain"): Promise<void> {
  const blob = new Blob([text], { type });
  if (isStandalone() && appleMobile()) {
    const file = new File([blob], name, { type });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (error) {
        // Closing the share sheet is not a failure.
        if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
      }
      return;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  // Safari starts the download after the click returns; revoking at once can cancel it.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
