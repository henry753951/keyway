import { escapeHtml } from "../../lib/html-page.ts";
import { safeHref } from "./markdown.ts";

type Rendered = { text: string; html: string };

// The same inline vocabulary as the announcement reader. No raw markup, images or embedded media.
const marks =
  /\[([^\]\n]{1,300})\]\(([^)\s]{1,2000})\)|(https?:\/\/[^\s<>()（）「」、，。]+[^\s<>()（）「」、，。.,;:!?'"])|\*\*([^*\n]+)\*\*|__([^_\n]+)__|`([^`\n]+)`|(?<![\w*])\*([^*\n]+)\*(?![\w*])|(?<![\w_])_([^_\n]+)_(?![\w_])/g;

/** Email readers need absolute targets, even for links to other pages in this deployment. */
function destination(raw: string, origin: string): string | null {
  if (!safeHref(raw) || /[\p{Cc}\\]/u.test(raw) || /%(?:0a|0d)/i.test(raw)) return null;
  const local = raw.startsWith("/");
  if (!local && !/^(?:https?:\/\/[^/]|mailto:[^/])/i.test(raw)) return null;
  const url = URL.parse(raw, origin);
  if (!url || url.username || url.password || (local && url.origin !== origin)) return null;
  return url.href;
}

function inline(source: string, origin: string, links = true): Rendered {
  let text = "",
    html = "",
    end = 0;
  function literal(value: string) {
    text += value;
    html += escapeHtml(value);
  }
  for (const match of source.matchAll(marks)) {
    literal(source.slice(end, match.index));
    end = match.index + match[0].length;
    const [, label, href, bare, strong, underlined, code, italic, em] = match;
    const target = href ?? bare;
    if (target !== undefined) {
      const content =
        label === undefined
          ? { text: target, html: escapeHtml(target) }
          : inline(label, origin, false);
      const link = links ? destination(target, origin) : null;
      text += content.text;
      if (link && label !== undefined && link !== content.text) text += "（" + link + "）";
      html += link
        ? `<a href="${escapeHtml(link)}" style="color:#245d49;text-decoration:underline">${content.html}</a>`
        : content.html;
    } else if (code !== undefined) {
      text += code;
      html += `<code style="background:#f0f2ee;border-radius:4px;padding:2px 4px;font-family:monospace">${escapeHtml(code)}</code>`;
    } else {
      const tag = strong !== undefined || underlined !== undefined ? "strong" : "em";
      const content = inline(strong ?? underlined ?? italic ?? em ?? "", origin, links);
      text += content.text;
      html += `<${tag}>${content.html}</${tag}>`;
    }
  }
  literal(source.slice(end));
  return { text, html };
}

function renderBody(body: string, origin: string): Rendered {
  const text: string[] = [];
  const html: string[] = [];
  let group: "ul" | "ol" | "p" | undefined;
  let count = 0;
  function flush() {
    if (!group) return;
    html.push(`</${group}>`);
    text.push("");
    group = undefined;
    count = 0;
  }
  for (const raw of body.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line) {
      flush();
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      flush();
      const tag = heading[1] === "#" ? "h2" : "h3";
      const content = inline(heading[2]!, origin);
      html.push(
        `<${tag} style="margin:24px 0 8px;font-size:${tag === "h2" ? 20 : 17}px;line-height:1.5">${content.html}</${tag}>`,
      );
      text.push(content.text, "");
      continue;
    }
    const item = /^\s*([-*+]|\d{1,3}[.)])\s+(.+)$/.exec(line);
    const kind = item ? (/^[0-9]/.test(item[1]!) ? "ol" : "ul") : "p";
    if (kind !== group) {
      flush();
      group = kind;
      html.push(`<${kind} style="margin:0 0 16px;padding-left:${kind === "p" ? "0" : "24px"}">`);
    }
    const content = inline(item?.[2] ?? line, origin);
    if (kind === "p") {
      if (count) html.push("<br>");
      html.push(content.html);
      text.push(content.text);
    } else {
      html.push(`<li>${content.html}</li>`);
      text.push((kind === "ol" ? `${count + 1}. ` : "• ") + content.text);
    }
    count++;
  }
  flush();
  return { text: text.join("\n").trim(), html: html.join("") };
}

/** Render both MIME alternatives from the full announcement and a trusted, server-built permalink. */
export function announcementContent(
  title: string,
  body: string,
  link: string,
): { subject: string; text: string; html: string } {
  const page = new URL(link);
  if (!["https:", "http:"].includes(page.protocol) || page.username || page.password)
    throw new Error("Invalid announcement permalink");
  const heading = title.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
  const content = renderBody(body, page.origin);
  const html = `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;background:#f6f5f0;color:#191c18;font:16px/1.75 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang TC',sans-serif">
<div style="padding:24px 12px">
<div style="max-width:600px;margin:0 auto;padding:28px 24px;background:#ffffff;border-radius:20px;overflow-wrap:anywhere;word-break:break-word">
<p style="margin:0 0 10px;color:#426653;font-size:14px;font-weight:600">Keyway · 公告</p>
<h1 style="margin:0 0 24px;font-size:26px;line-height:1.4">${escapeHtml(heading)}</h1>
${content.html}
<p style="margin:28px 0 0"><a href="${escapeHtml(page.href)}" style="display:inline-block;background:#254d3b;color:#ffffff;border-radius:24px;padding:10px 22px;font-weight:600;text-decoration:none">查看公告</a></p>
</div></div></body></html>`;
  return {
    subject: `Keyway · 公告｜${heading}`,
    text: `${heading}\n\n${content.text}\n\n查看公告\n${page.href}`,
    html,
  };
}
