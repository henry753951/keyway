import assert from "node:assert/strict";
import test from "node:test";
import { announcementContent } from "../src/features/announcements/email-content.ts";

const page = "https://portal.example.test:8443/announcements/a/example";

test("announcement mail keeps the entire body, line breaks, headings and contiguous lists in both alternatives", () => {
  const end = "完整內容的末尾";
  const body = [
    "# 本週更新",
    "第一行",
    "第二行",
    "",
    "## 使用步驟",
    "- **登入**",
    "* _查看_",
    "+ `x < y`",
    "1. 第一項",
    "2) 第二項",
    "### 注意",
    "__重點__ 和 *說明*",
    "內文".repeat(9650) + end,
  ].join("\r\n");
  const { subject, text, html } = announcementContent("系統轉移", body, page);
  assert.equal(subject, "Keyway · 公告｜系統轉移");
  assert.match(html, /<h1[^>]*>系統轉移<\/h1>/);
  assert.match(html, /<h2[^>]*>本週更新<\/h2>/);
  assert.match(html, /<h3[^>]*>使用步驟<\/h3>/);
  assert.match(html, /第一行<br>第二行/);
  assert.match(
    html,
    /<ul[^>]*><li><strong>登入<\/strong><\/li><li><em>查看<\/em><\/li><li><code[^>]*>x &lt; y<\/code><\/li><\/ul>/,
  );
  assert.match(html, /<ol[^>]*><li>第一項<\/li><li>第二項<\/li><\/ol>/);
  assert.match(html, /<strong>重點<\/strong> 和 <em>說明<\/em>/);
  assert.match(
    text,
    /第一行\n第二行\n\n使用步驟\n\n• 登入\n• 查看\n• x < y\n\n1. 第一項\n2. 第二項/,
  );
  assert.ok(html.includes("內文".repeat(9650) + end));
  assert.ok(text.endsWith(end + "\n\n查看公告\n" + page));
  assert.ok(html.includes('href="' + page + '"'));
  assert.match(html, />查看公告<\/a>/);
});

test("links preserve labels and useful destinations, and local links use the trusted origin", () => {
  const { text, html } = announcementContent(
    "連結",
    "[**個人資料**](/account?x=1&y=2) 和 https://example.test/doc。\n[信箱](mailto:help@example.test) [外部](http://example.test/help)\n`https://example.test/code`",
    page,
  );
  assert.match(
    html,
    /href="https:\/\/portal\.example\.test:8443\/account\?x=1&amp;y=2"[^>]*><strong>個人資料<\/strong><\/a>/,
  );
  assert.match(text, /個人資料（https:\/\/portal\.example\.test:8443\/account\?x=1&y=2）/);
  assert.ok(html.includes('href="https://example.test/doc"'));
  assert.ok(html.includes('href="mailto:help@example.test"'));
  assert.ok(html.includes('href="http://example.test/help"'));
  assert.ok(!html.includes('href="https://example.test/code"'));
  assert.equal(html.match(/<a /g)?.length, 5);
});

test("untrusted markup, links and header controls are inert", () => {
  const hostile = [
    "javascript:alert(1)",
    "data:text/html,x",
    "//bad.test/path",
    "/\\bad.test",
    "https://name:pass@bad.test/",
    "mailto:owner@example.test?subject=x%0d%0aBcc:y",
    "file:///tmp/x",
  ];
  const { subject, html, text } = announcementContent(
    "標題\r\nBcc: fake <img src=x>",
    [
      '<script>alert("test")</script> <img src=x onerror="test"> & 原文',
      ...hostile.map((href) => "[安全標籤](" + href + ")"),
      "`<svg onload=alert(1)>`",
    ].join("\n"),
    page,
  );
  assert.doesNotMatch(subject, /[\r\n]/);
  assert.doesNotMatch(html, /<(?:img|svg|script|iframe|style|object|link)\b|\bsrc="/i);
  assert.match(html, /&lt;script&gt;alert\(&quot;test&quot;\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x onerror=&quot;test&quot;&gt; &amp; 原文/);
  assert.equal(html.match(/<a /g)?.length, 1);
  for (const href of hostile) assert.ok(!text.includes(href));
  assert.throws(() => announcementContent("Test", "Body", "javascript:bad"));
});

test("link attributes cannot break out or generate nested anchors", () => {
  const { html } = announcementContent(
    "公告",
    '[https://other.test](https://example.test/path?x="a"&b=2)',
    page,
  );
  assert.equal(html.match(/<a /g)?.length, 2);
  assert.match(html, /href="https:\/\/example\.test\/path\?x=%22a%22&amp;b=2"/);
});
