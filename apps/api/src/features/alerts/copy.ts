import type { Alert } from "./webhook.ts";

/**
 * zh-Hant text for one alert: the title says what is wrong and where, the summary what was
 * measured, the hint what to check first. Local monitoring rules carry the text in `title`, `description` and `hint`
 * annotations; the common upstream kube-prometheus rules are translated here; anything
 * else falls back to its alert name and upstream summary.
 */
export type AlertCopy = { title: string; summary: string; hint: string };

export const TITLE_MAX = 120;
export const SUMMARY_MAX = 300;
export const HINT_MAX = 200;

const clip = (value: string, max: number) => {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

type Labels = Record<string, string>;

/** "命名空間/名稱" when both are known. */
const within = (labels: Labels, name: string | undefined) =>
  [labels.namespace, name].filter(Boolean).join("/") || "叢集";

const upstream: Record<string, (labels: Labels) => AlertCopy> = {
  KubePodCrashLooping: (l) => ({
    title: `${within(l, l.pod)} 一直重新啟動`,
    summary: `容器 ${l.container ?? "?"} 反覆崩潰後重新啟動（CrashLoopBackOff）。`,
    hint: "查看上一次的日誌：kubectl logs --previous；常見原因是設定或密鑰缺漏。",
  }),
  KubePodNotReady: (l) => ({
    title: `${within(l, l.pod)} 一直沒有就緒`,
    summary: "Pod 超過 15 分鐘沒有進入就緒狀態。",
    hint: "kubectl describe pod 看事件，確認映像能拉取、探測有回應。",
  }),
  KubeContainerWaiting: (l) => ({
    title: `${within(l, l.pod)} 的容器一直在等待`,
    summary: `容器 ${l.container ?? "?"} 停在等待狀態超過一小時（${l.reason ?? "原因不明"}）。`,
    hint: "kubectl describe pod 看等待原因。",
  }),
  KubeJobFailed: (l) => ({
    title: `工作 ${within(l, l.job_name)} 執行失敗`,
    summary: "Kubernetes Job 沒有成功完成；失敗的 Job 會保留一段時間供查看。",
    hint: "kubectl logs job/<名稱> 查看失敗原因，修正後刪除該 Job 即可解除告警。",
  }),
  KubeDeploymentReplicasMismatch: (l) => ({
    title: `${within(l, l.deployment)} 可用副本不足`,
    summary: "部署的可用副本數持續低於設定值。",
    hint: "查看 Pod 是否無法排程、映像拉取失敗或探測失敗。",
  }),
  KubeStatefulSetReplicasMismatch: (l) => ({
    title: `${within(l, l.statefulset)} 可用副本不足`,
    summary: "StatefulSet 的可用副本數持續低於設定值。",
    hint: "查看 Pod 狀態與磁碟區是否掛載成功。",
  }),
  KubeDaemonSetRolloutStuck: (l) => ({
    title: `${within(l, l.daemonset)} 部署卡住`,
    summary: "DaemonSet 有節點一直沒有跑起最新版本。",
    hint: "確認所有節點都在線；離線節點上的 DaemonSet 會一直卡住。",
  }),
  KubeNodeNotReady: (l) => ({
    title: `節點 ${l.node ?? "?"} 未就緒`,
    summary: "節點超過 15 分鐘沒有回報就緒。",
    hint: "確認該節點的 VM 是否開機、k3s 是否在執行。",
  }),
  KubeNodeUnreachable: (l) => ({
    title: `節點 ${l.node ?? "?"} 無法連線`,
    summary: "控制平面連不到這個節點。",
    hint: "確認該節點的 VM 與網路。",
  }),
  KubePersistentVolumeFillingUp: (l) => ({
    title: `磁碟區 ${within(l, l.persistentvolumeclaim)} 快滿了`,
    summary: "持久磁碟區的可用空間偏低，或預計很快用完。",
    hint: "清理資料或擴充磁碟區。",
  }),
  NodeFilesystemSpaceFillingUp: (l) => ({
    title: `${l.instance ?? "節點"} 的 ${l.mountpoint ?? "檔案系統"} 空間快用完`,
    summary: "依目前速度，磁碟空間將在短時間內用完。",
    hint: "清理映像與日誌：k3s crictl rmi --prune、journalctl --vacuum-size。",
  }),
  NodeFilesystemAlmostOutOfSpace: (l) => ({
    title: `${l.instance ?? "節點"} 的 ${l.mountpoint ?? "檔案系統"} 幾乎沒有空間`,
    summary: "可用空間低於 5%。",
    hint: "立刻清理映像與日誌，避免資料庫與服務寫入失敗。",
  }),
  TargetDown: (l) => ({
    title: `監控抓不到 ${l.job ?? "目標"}（${l.namespace ?? "叢集"}）`,
    summary: "部分監控目標連續無法抓取指標。",
    hint: "確認對應的服務與節點是否在線。",
  }),
  KubeCPUOvercommit: () => ({
    title: "叢集 CPU 超額配置",
    summary: "Pod 要求的 CPU 已超過節點失效時能承受的量。",
    hint: "減少資源要求，或修復離線的節點。",
  }),
  KubeMemoryOvercommit: () => ({
    title: "叢集記憶體超額配置",
    summary: "Pod 要求的記憶體已超過節點失效時能承受的量。",
    hint: "減少資源要求，或修復離線的節點。",
  }),
};

/** Where an unknown alert happened, from the labels most rules carry. */
function place(labels: Labels): string {
  const target = labels.pod ?? labels.deployment ?? labels.job_name ?? labels.service;
  if (labels.namespace && target) return `${labels.namespace}/${target}`;
  return labels.namespace ?? labels.node ?? labels.instance ?? labels.job ?? "";
}

export function describeAlert(alert: Pick<Alert, "labels" | "annotations">): AlertCopy {
  const { labels, annotations } = alert;
  const name = labels.alertname ?? "未命名告警";
  const known = Object.hasOwn(upstream, name) ? upstream[name] : undefined;
  const base: AlertCopy = annotations.title
    ? {
        title: annotations.title,
        summary: annotations.description ?? annotations.summary ?? "",
        hint: annotations.hint ?? "",
      }
    : known
      ? known(labels)
      : {
          title: `監控告警 ${name}${place(labels) ? `：${place(labels)}` : ""}`,
          summary: annotations.summary ?? annotations.description ?? "",
          hint: "到 Grafana 的 Alerting 頁面查看這項告警的詳情。",
        };
  return {
    title: clip(base.title, TITLE_MAX),
    summary: clip(base.summary, SUMMARY_MAX),
    hint: clip(base.hint, HINT_MAX),
  };
}
