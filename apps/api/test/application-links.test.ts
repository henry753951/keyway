import assert from "node:assert/strict";
import test from "node:test";
import {
  isLanHost,
  linkVisible,
  normalizeLinkUrl,
} from "../src/features/application-links/links.ts";

test("bare LAN addresses become http, other bare hosts https", () => {
  assert.equal(normalizeLinkUrl("10.20.1.20:5000"), "http://10.20.1.20:5000/");
  assert.equal(normalizeLinkUrl(" 192.168.1.5/admin "), "http://192.168.1.5/admin");
  assert.equal(normalizeLinkUrl("[fd00::5]:8080"), "http://[fd00::5]:8080/");
  assert.equal(normalizeLinkUrl("localhost:3000"), "http://localhost:3000/");
  assert.equal(normalizeLinkUrl("nas.example.org"), "https://nas.example.org/");
  assert.equal(
    normalizeLinkUrl("nas.example.org:5001/files"),
    "https://nas.example.org:5001/files",
  );
});

test("full URLs are normalized; HTTP only for LAN addresses", () => {
  assert.equal(
    normalizeLinkUrl("HTTPS://Docs.Example.org/a?b=1#c"),
    "https://docs.example.org/a?b=1#c",
  );
  assert.equal(normalizeLinkUrl("http://100.64.0.7:8000"), "http://100.64.0.7:8000/");
  assert.equal(normalizeLinkUrl("http://172.20.0.1/"), "http://172.20.0.1/");
  assert.equal(normalizeLinkUrl("http://example.org/"), null);
  assert.equal(normalizeLinkUrl("http://8.8.8.8/"), null);
  assert.equal(normalizeLinkUrl("http://172.32.0.1/"), null);
});

test("unsafe or unusable addresses are refused", () => {
  for (const value of [
    "",
    "   ",
    "javascript:alert(1)",
    "JavaScript://example.org/%0aalert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "ftp://files.example.org/",
    "mailto:lab@example.org",
    "https://user:pass@example.org/",
    "https://exa mple.org/",
    "https://example.org/\u0000",
    "//example.org/",
    "/relative/path",
    "nas",
    "https://nas/",
    `https://example.org/${"a".repeat(2100)}`,
  ])
    assert.equal(normalizeLinkUrl(value), null, JSON.stringify(value));
});

test("LAN host detection covers private, VPN and loopback ranges only", () => {
  for (const host of [
    "10.0.0.1",
    "172.16.0.1",
    "192.168.0.1",
    "100.100.1.1",
    "127.0.0.1",
    "[::1]",
    "fd12::1",
    "localhost",
  ])
    assert.equal(isLanHost(host), true, host);
  for (const host of ["8.8.8.8", "140.116.1.1", "2001:db8::1", "example.org", "10.example.org"])
    assert.equal(isLanHost(host), false, host);
});

test("links without roles follow the app; others need a shared role", () => {
  assert.equal(linkVisible([], ["member"]), true);
  assert.equal(linkVisible([], []), true);
  assert.equal(linkVisible(["admin"], ["member"]), false);
  assert.equal(linkVisible(["admin", "member"], ["member"]), true);
  assert.equal(linkVisible(["admin"], []), false);
});
