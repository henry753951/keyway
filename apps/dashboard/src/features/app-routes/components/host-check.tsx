import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import { Row } from "@/components/inset-group";
import { routeErrorMessage } from "./shared";

export function HostCheck({ host, routeId }: { host: string; routeId?: string }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function check() {
    if (busy) return;
    setBusy(true);
    try {
      const result = parseAs(schemas.CustomHostCheck)(
        await request("/admin/app-routes/custom-host-check", jsonBody("POST", { host, routeId })),
      );
      setStatus(
        result.ok
          ? `符合 WAN 位址 ${result.expected}`
          : result.reason === "missing"
            ? "找不到 DNS 紀錄"
            : result.reason === "unreachable"
              ? "暫時無法查詢 DNS"
              : `目前解析為 ${result.found.join("、")}，預期為 ${result.expected}`,
      );
    } catch (error) {
      setStatus(routeErrorMessage(error, "暫時無法檢查網址。"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Row
      icon={RefreshCw}
      label={busy ? "檢查中…" : "檢查 DNS"}
      detail={<span aria-live="polite">{status || "使用伺服器的 DNS 解析結果"}</span>}
      onClick={() => void check()}
    />
  );
}
