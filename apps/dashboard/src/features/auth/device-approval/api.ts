import * as z from "zod/mini";
import { jsonBody, request } from "@/api/client";
import { parseAs, schemas, type Me } from "@/api/contract";

/**
 * A member sign-in after the email step. The new device starts it (the answer is the same for
 * every identity), then mails the code or asks the account's other devices (用其他裝置核准
 * 登入), where the person taps the matching number and confirms with a Passkey.
 */

export type Started = z.infer<typeof schemas.SignInStarted>;
export type RequestState = z.infer<typeof schemas.SignInRequestState>["state"];
export type ApprovalRequest = z.infer<typeof schemas.SignInApprovalRequest>;
export type ApprovalSetting = z.infer<typeof schemas.DeviceApprovalSetting>;

const parseStarted = parseAs(schemas.SignInStarted);
const parseState = parseAs(schemas.SignInRequestState);
const parseRequest = parseAs(schemas.SignInApprovalRequest);
const parseRequests = parseAs(z.object({ requests: z.array(schemas.SignInApprovalRequest) }));
const parseOptions = parseAs(schemas.PasskeyOptions);
const parseSetting = parseAs(schemas.DeviceApprovalSetting);

const writeHeaders = { "X-Requested-With": "XMLHttpRequest" };

/** `headers`: the human check's (Turnstile) answer for this start. */
export async function startSignIn(
  identity: string,
  headers: Record<string, string> = {},
): Promise<Started> {
  const init = jsonBody("POST", { identity });
  return parseStarted(
    await request("/auth/sign-in/start", {
      ...init,
      headers: { ...(init.headers as Record<string, string>), ...headers },
    }),
  );
}

/** Waits up to 25 s on the server for a change; `approved` comes with the signed-in account. */
export async function waitForApproval(
  id: string,
  signal: AbortSignal,
): Promise<{ state: RequestState; me?: Me }> {
  const data = parseState(
    await request(`/auth/sign-in/requests/${encodeURIComponent(id)}`, { signal }),
  );
  return data.state === "approved" && data.user
    ? { state: data.state, me: data.user }
    : { state: data.state };
}

/** 用其他裝置核准: asks the account's recent devices (or mails the code when none can be). */
export async function askDevices(id: string) {
  return parseAs(schemas.SignInDevicesAsked)(
    await request(`/auth/sign-in/requests/${encodeURIComponent(id)}/devices`, {
      method: "POST",
      headers: writeHeaders,
    }),
  );
}

/** 寄送驗證碼, 改用驗證碼 and 重新寄送: mails the code and stops asking the devices. */
export async function mailCodeInstead(id: string): Promise<void> {
  await request(`/auth/sign-in/requests/${encodeURIComponent(id)}/email`, {
    method: "POST",
    headers: writeHeaders,
  });
}

/** Open requests this device may approve. */
export async function openApprovalRequests(signal?: AbortSignal): Promise<ApprovalRequest[]> {
  return parseRequests(await request("/me/sign-in-requests", { signal })).requests;
}

export async function approvalRequest(id: string, signal?: AbortSignal): Promise<ApprovalRequest> {
  return parseRequest(await request(`/me/sign-in-requests/${encodeURIComponent(id)}`, { signal }));
}

export async function approvalOptions(
  id: string,
  number: number,
): Promise<{ challengeId: string; options: unknown }> {
  return parseOptions(
    await request(
      `/me/sign-in-requests/${encodeURIComponent(id)}/options`,
      jsonBody("POST", { number }),
    ),
  );
}

export async function approve(
  id: string,
  input: { number: number; challengeId: string; credential: PublicKeyCredentialJSON },
): Promise<void> {
  await request(`/me/sign-in-requests/${encodeURIComponent(id)}/approve`, jsonBody("POST", input));
}

export async function deny(id: string): Promise<void> {
  await request(`/me/sign-in-requests/${encodeURIComponent(id)}/deny`, {
    method: "POST",
    headers: writeHeaders,
  });
}

export async function approvalSetting(signal?: AbortSignal): Promise<ApprovalSetting> {
  return parseSetting(await request("/me/security/device-approval", { signal }));
}
export async function setApprovalEnabled(enabled: boolean): Promise<ApprovalSetting> {
  return parseSetting(await request("/me/security/device-approval", jsonBody("PUT", { enabled })));
}
/**
 * 接收登入請求 for one of my devices. Turning it on for another device needs 確認是你本人
 * (call through `useReauth`); turning it off applies at once.
 */
export async function setDeviceAccepts(sessionId: string, accepts: boolean): Promise<void> {
  await request(
    `/me/sessions/${encodeURIComponent(sessionId)}/sign-in-requests`,
    jsonBody("PUT", { accepts }),
  );
}

export async function setThisDeviceAccepts(accepts: boolean): Promise<ApprovalSetting> {
  return parseSetting(
    await request("/me/sessions/current/sign-in-requests", jsonBody("PUT", { accepts })),
  );
}
