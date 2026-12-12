import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/*
 * The announcement body: a small Markdown subset rendered to React elements, never HTML, so a
 * body can hold nothing but text, emphasis, code, lists and links. The server refuses link
 * targets other than https, http, mailto and Keyway paths; this renderer checks them again.
 *
 *   # 標題 / ## 標題       a heading
 *   - 項目 / 1. 項目       a list
 *   **粗體** *斜體* `代碼`  [文字](https://…)  https://… (bare)
 */

/** Where a link may point: the web, mail, or a page of this Keyway. */
export function safeHref(href: string): boolean {
  if (href.startsWith("/")) return !href.startsWith("//") && !href.startsWith("/\\");
  try {
    return ["https:", "http:", "mailto:"].includes(new URL(href).protocol);
  } catch {
    return false;
  }
}

const inlinePattern =
  /\[([^\]\n]{1,300})\]\(([^)\s]{1,2000})\)|(https?:\/\/[^\s<>()（）「」、，。]+[^\s<>()（）「」、，。.,;:!?'"])|\*\*([^*\n]+)\*\*|__([^_\n]+)__|`([^`\n]+)`|(?<![\w*])\*([^*\n]+)\*(?![\w*])|(?<![\w_])_([^_\n]+)_(?![\w_])/g;

function Link({ href, children }: { href: string; children: ReactNode }) {
  if (!safeHref(href)) return <>{children}</>;
  const internal = href.startsWith("/");
  return (
    <a
      href={href}
      className="font-medium text-link underline decoration-link/30 underline-offset-[3px] hover:decoration-link"
      {...(internal ? {} : { target: "_blank", rel: "noopener noreferrer" })}
    >
      {children}
    </a>
  );
}

/** One line's inline marks. */
export function inline(textLine: string, keyPrefix = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of textLine.matchAll(inlinePattern)) {
    const at = match.index ?? 0;
    if (at > last) out.push(textLine.slice(last, at));
    const key = `${keyPrefix}-${index++}`;
    const [, label, href, bare, bold, bold2, code, italic, italic2] = match;
    if (label !== undefined && href !== undefined)
      out.push(
        <Link key={key} href={href}>
          {inline(label, key)}
        </Link>,
      );
    else if (bare !== undefined)
      out.push(
        <Link key={key} href={bare}>
          {bare}
        </Link>,
      );
    else if (bold !== undefined || bold2 !== undefined)
      out.push(
        <strong key={key} className="font-semibold">
          {inline(bold ?? bold2 ?? "", key)}
        </strong>,
      );
    else if (code !== undefined)
      out.push(
        <code key={key} className="rounded-md bg-muted px-1 py-0.5 font-mono text-[0.9em]">
          {code}
        </code>,
      );
    else out.push(<em key={key}>{inline(italic ?? italic2 ?? "", key)}</em>);
    last = at + match[0].length;
  }
  if (last < textLine.length) out.push(textLine.slice(last));
  return out;
}

type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "h"; level: 1 | 2; text: string }
  | { kind: "ul" | "ol"; items: string[] };

/** Splits the body into paragraphs, headings and lists. */
export function blocks(body: string): Block[] {
  const out: Block[] = [];
  for (const raw of body.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const prev = out.at(-1);
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.+)$/.exec(line);
    const number = /^\s*\d{1,3}[.)]\s+(.+)$/.exec(line);
    if (!line.trim()) out.push({ kind: "p", lines: [] });
    else if (heading)
      out.push({ kind: "h", level: heading[1]!.length === 1 ? 1 : 2, text: heading[2]! });
    else if (bullet) {
      if (prev?.kind === "ul") prev.items.push(bullet[1]!);
      else out.push({ kind: "ul", items: [bullet[1]!] });
    } else if (number) {
      if (prev?.kind === "ol") prev.items.push(number[1]!);
      else out.push({ kind: "ol", items: [number[1]!] });
    } else if (prev?.kind === "p" && prev.lines.length) prev.lines.push(line);
    else out.push({ kind: "p", lines: [line] });
  }
  return out.filter((block) => block.kind !== "p" || block.lines.length > 0);
}

/** The body as reading text: 15–16 px, comfortable line height, links tinted and underlined. */
export function AnnouncementBody({ body, className }: { body: string; className?: string }) {
  return (
    <div className={cn("grid gap-3 text-[15.5px] leading-7 break-words", className)}>
      {blocks(body).map((block, index) => {
        const key = `b${index}`;
        if (block.kind === "h")
          return block.level === 1 ? (
            <h3 key={key} className="pt-1 text-[17px] font-semibold">
              {inline(block.text, key)}
            </h3>
          ) : (
            <h4 key={key} className="pt-1 text-[15.5px] font-semibold">
              {inline(block.text, key)}
            </h4>
          );
        if (block.kind === "ul" || block.kind === "ol") {
          const List = block.kind;
          return (
            <List
              key={key}
              className={cn("grid gap-1 pl-5", block.kind === "ul" ? "list-disc" : "list-decimal")}
            >
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex} className="pl-1 marker:text-muted-foreground">
                  {inline(item, `${key}-${itemIndex}`)}
                </li>
              ))}
            </List>
          );
        }
        if (block.kind !== "p") return null;
        return (
          <p key={key}>
            {block.lines.flatMap((line, lineIndex) => [
              ...(lineIndex ? [<br key={`${key}-br${lineIndex}`} />] : []),
              ...inline(line, `${key}-${lineIndex}`),
            ])}
          </p>
        );
      })}
    </div>
  );
}
