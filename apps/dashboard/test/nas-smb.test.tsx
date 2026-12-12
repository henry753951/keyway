import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ConnectGuide } from "../src/features/nas/connect-guide";
import { GENERATED_LENGTH, passwordCharsets, randomPassword } from "../src/features/nas/password";
import { connectSteps, detectDesktopOs, parseSmbPath } from "../src/features/nas/smb";
import {
  fromBase64Url,
  openPassword,
  randomBytes,
  sealPassword,
  toBase64Url,
} from "../src/features/nas/vault-crypto";

test("desktop system comes from client hints first, then the user agent", () => {
  const ua = {
    windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131",
    mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605",
    ubuntu: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  };
  expect(detectDesktopOs(ua.windows)).toBe("windows");
  expect(detectDesktopOs(ua.mac)).toBe("macos");
  expect(detectDesktopOs(ua.ubuntu)).toBe("linux");
  expect(detectDesktopOs(ua.windows, "macOS")).toBe("macos");
  expect(detectDesktopOs(ua.mac, "Linux")).toBe("macos");
  expect(detectDesktopOs("")).toBe("windows");
});

test("SMB paths become each system's address with the real host, share and user", () => {
  const target = parseSmbPath("\\\\10.0.0.46\\home");
  expect(target).toEqual({ host: "10.0.0.46", share: "home" });
  expect(parseSmbPath("smb://10.0.0.46/home")).toBeNull();
  expect(parseSmbPath("\\\\host")).toBeNull();
  expect(connectSteps("windows", target!, "demo_a_1")).toEqual([
    { label: "網路位置", value: "\\\\10.0.0.46\\home" },
  ]);
  expect(connectSteps("macos", target!, "demo_a_1")).toEqual([
    { label: "伺服器位址", value: "smb://10.0.0.46/home" },
  ]);
  const linux = connectSteps("linux", target!, "demo_a_1");
  expect(linux[0]!.value).toBe("smb://10.0.0.46/home");
  expect(linux[1]!.value).toContain("mount -t cifs //10.0.0.46/home /mnt/nas");
  expect(linux[1]!.value).toContain("username=demo_a_1,uid=$(id -u),gid=$(id -g)");
});

test("connection guide opens on the chosen system and keeps one copy button per value", () => {
  const html = renderToStaticMarkup(
    <ConnectGuide smbPath={"\\\\nas.example\\home"} username="demo_a_1" initialOs="macos" />,
  );
  expect(html).toContain("smb://nas.example/home");
  expect(html).toContain("⌘K");
  expect(html).not.toContain("mount -t cifs");
  expect(html.match(/role="tab"/g)).toHaveLength(3);
  expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
  expect(html).toContain("複製伺服器位址");
  expect(html).toContain("複製使用者名稱");
});

test("generated passwords have the length, alphabet and every class", () => {
  const alphabet = passwordCharsets.join("");
  for (let i = 0; i < 200; i++) {
    const value = randomPassword();
    expect(value).toHaveLength(GENERATED_LENGTH);
    expect([...value].every((char) => alphabet.includes(char))).toBe(true);
    for (const chars of passwordCharsets)
      expect([...value].some((char) => chars.includes(char))).toBe(true);
  }
  // Bytes at or above the unbiased limit are skipped rather than folded.
  let calls = 0;
  const value = randomPassword((bytes) => {
    calls++;
    bytes.fill(calls === 1 ? 255 : 0);
    if (calls > 1) for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7 + calls) % 66;
    return bytes;
  });
  expect(calls).toBeGreaterThan(1);
  expect(value).toHaveLength(GENERATED_LENGTH);
});

test("encrypted copy opens only with the same Passkey PRF output, user and credential", async () => {
  const prfOutput = randomBytes(32);
  const prfSalt = randomBytes(32);
  const userId = "11111111-1111-4111-8111-111111111111";
  const sealed = await sealPassword({
    password: "Correct-Horse-Battery-9!",
    userId,
    credentialId: "cred-a",
    prfOutput,
    prfSalt,
  });
  expect(fromBase64Url(sealed.iv)).toHaveLength(12);
  expect(fromBase64Url(sealed.prfSalt)).toEqual(prfSalt);
  expect(fromBase64Url(sealed.wrappedKey)).toHaveLength(48);
  expect(sealed.ciphertext).not.toContain("Correct");
  const opened = await openPassword(sealed, { userId, credentialId: "cred-a", prfOutput });
  expect(opened).toBe("Correct-Horse-Battery-9!");
  await expect(
    openPassword(sealed, { userId, credentialId: "cred-a", prfOutput: randomBytes(32) }),
  ).rejects.toThrow();
  await expect(
    openPassword(sealed, { userId, credentialId: "cred-b", prfOutput }),
  ).rejects.toThrow();
  await expect(
    openPassword(sealed, {
      userId: "22222222-2222-4222-8222-222222222222",
      credentialId: "cred-a",
      prfOutput,
    }),
  ).rejects.toThrow();
  const tampered = fromBase64Url(sealed.ciphertext);
  tampered[0]! ^= 1;
  await expect(
    openPassword(
      { ...sealed, ciphertext: toBase64Url(tampered) },
      { userId, credentialId: "cred-a", prfOutput },
    ),
  ).rejects.toThrow();
});
