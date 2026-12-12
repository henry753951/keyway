/** The source URL is public build metadata. Release builds point at an immutable revision. */
export function ProjectLinks() {
  const url = import.meta.env?.VITE_KEYWAY_SOURCE_URL ?? "https://github.com/henry753951/keyway";
  return (
    <span className="inline-flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
      <a href={url} rel="noreferrer" target="_blank" className="underline underline-offset-4">
        Keyway 原始碼
      </a>
      <a
        href="/third-party-notices.txt"
        target="_blank"
        rel="noreferrer"
        className="underline underline-offset-4"
      >
        第三方授權
      </a>
    </span>
  );
}
