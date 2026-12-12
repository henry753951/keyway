import { ArrowUpRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { PageHeader } from "@/components/page-layout";
import { CodeBlock, CodeTabs } from "./code-block";
import { FlowDiagram } from "./flow-diagram";
import {
  claimRows,
  EXAMPLE_HOST,
  headerRows,
  InlineCode as C,
  KEYS_URL,
  KEYWAY_ORIGIN,
  samples,
  type ReferenceRow,
} from "./reference";
import { TableOfContents, type TocItem } from "./toc";

/**
 * 應用路由 › 應用整合: how an app behind the gateway learns who the visitor is and proves it.
 * The same content lives in docs/GATEWAY-IDENTITY.md for the repository.
 */

const sections: TocItem[] = [
  { id: "overview", title: "概覽" },
  { id: "how-it-works", title: "運作方式" },
  { id: "headers", title: "收到的標頭" },
  { id: "verify", title: "身分簽章驗證" },
  { id: "claims", title: "Claims" },
  { id: "examples", title: "程式碼範例" },
  { id: "rotation", title: "金鑰輪替" },
  { id: "security", title: "安全須知" },
  { id: "demo", title: "範例應用" },
  { id: "troubleshooting", title: "疑難排解" },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 pt-10 first:pt-0">
      <h2
        id={`${id}-title`}
        tabIndex={-1}
        className="text-lg font-semibold tracking-tight outline-none"
      >
        {title}
      </h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-pretty [&_a]:text-[var(--link)] [&_a]:underline-offset-4 hover:[&_a]:underline">
        {children}
      </div>
    </section>
  );
}

/** A reference list: name and type on the left, meaning on the right (stacked on phones). */
function Reference({
  rows,
  label,
  extra,
}: {
  rows: ReferenceRow[];
  label: string;
  extra?: string;
}) {
  return (
    <dl aria-label={label} className="divide-y divide-border overflow-hidden rounded-2xl bg-card">
      {rows.map((row) => (
        <div
          key={row.name}
          className="grid gap-1 px-4 py-3 sm:grid-cols-[minmax(0,15rem)_1fr] sm:gap-4"
        >
          <dt className="min-w-0">
            <code className="font-mono text-[13px] font-medium [overflow-wrap:anywhere]">
              {row.name}
            </code>
            {row.type && (
              <span className="block font-mono text-[12px] text-muted-foreground">{row.type}</span>
            )}
          </dt>
          <dd className="text-[14px]">
            {row.text}
            {row.when && (
              <span className="mt-0.5 block text-[12px] text-muted-foreground">
                {extra}
                {row.when}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Steps({ children }: { children: ReactNode[] }) {
  return (
    <ol className="space-y-3">
      {children.map((child, index) => (
        <li key={index} className="flex gap-3">
          <span
            aria-hidden
            className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-primary text-[12px] font-semibold text-primary-foreground"
          >
            {index + 1}
          </span>
          <span className="min-w-0">{child}</span>
        </li>
      ))}
    </ol>
  );
}

function Checklist({ items }: { items: [string, ReactNode][] }) {
  return (
    <ul className="space-y-3">
      {items.map(([title, text]) => (
        <li key={title}>
          <p className="font-semibold">{title}</p>
          <p className="text-muted-foreground">{text}</p>
        </li>
      ))}
    </ul>
  );
}

export function GatewayDocsPage() {
  const [language, setLanguage] = useState("node");
  return (
    <div className="xl:grid xl:grid-cols-[minmax(0,46rem)_13rem] xl:justify-between xl:gap-12">
      <article className="min-w-0">
        <PageHeader
          title="應用整合"
          description="經過 Keyway 閘道的應用如何得知訪客是誰，並驗證這份身分確實來自閘道。"
        />
        <TableOfContents items={sections} variant="inline" />

        <Section id="overview" title="概覽">
          <p>
            需要登入或權杖的路徑，閘道會在轉給你的服務前加上 <C>X-Keyway-Identity</C>：一份 ES256
            簽章的 compact JWS（JWT 格式），有效 60 秒，只對這條路由的網址有效。
          </p>
          <p>
            同時附上方便讀取的明文標頭 <C>X-Auth-Request-*</C>。明文標頭<strong>沒有簽章</strong>
            ，驗證過 <C>X-Keyway-Identity</C>{" "}
            之後才當作快捷方式使用。公開路徑不帶任何身分標頭；訪客自己送來的同名標頭一律被閘道移除。
          </p>
          <CodeBlock
            code={KEYS_URL}
            label="公開金鑰組網址"
            caption="公開金鑰（JWKS，可快取 5 分鐘）"
          />
        </Section>

        <Section id="how-it-works" title="運作方式">
          <FlowDiagram />
          <p>
            Traefik 收到請求後先問同一台主機上的閘道 agent。agent 只查記憶體中的存取狀態，不呼叫
            Keyway；允許時回傳身分標頭與簽章，Traefik 移除訪客自帶的版本後轉給你的服務。
          </p>
          <p>
            簽章金鑰由 Keyway 產生並定期輪替，私鑰以只有 agent
            能解開的方式隨存取狀態送達。同一個登入在同一條路由上的簽章會重複使用到剩 30
            秒為止，所以每個請求的額外成本只是一次記憶體查詢。
          </p>
        </Section>

        <Section id="headers" title="收到的標頭">
          <Reference rows={headerRows} label="閘道轉給應用的標頭" extra="出現於：" />
          <p className="text-[14px] text-muted-foreground">
            HTTP 標頭只能可靠傳送 ASCII，所以顯示名稱以 percent-encoding 傳送；簽章裡的 <C>name</C>{" "}
            是一般 UTF-8 字串。閘道 cookie 與 <C>kwy_</C> 存取權杖不會轉給應用；應用自己的 cookie
            與其他 <C>Authorization</C> 照常保留。
          </p>
        </Section>

        <Section id="verify" title="身分簽章（JWS）驗證">
          <Steps>
            {[
              <>
                讀取 <C>X-Keyway-Identity</C>。沒有就當作未登入。
              </>,
              <>
                解析 JWS 標頭：<C>alg</C> 必須是 <C>ES256</C>，<C>kid</C>{" "}
                指向金鑰組裡的金鑰。不接受其他演算法，包括 <C>none</C>。
              </>,
              <>
                從 <C>{KEYS_URL}</C> 取得金鑰組並快取；遇到不認得的 <C>kid</C>{" "}
                時重新取得一次，並加上節流（例如每 10–30 秒最多一次）。
              </>,
              <>以 P-256 公鑰驗證簽章（64 bytes 的 r‖s）。</>,
              <>
                檢查 <C>iss</C> 是 <C>{KEYWAY_ORIGIN}</C>、<C>aud</C> 是
                <strong>你自己的路由網址</strong>
                （設定值，不要取自請求的 Host）、<C>exp</C> 未過，容許約 5 秒時鐘誤差。
              </>,
              <>
                通過後才使用 claims。<C>roles</C> 是 Keyway
                角色；應用自己的資料與欄位權限仍由應用決定。
              </>,
            ]}
          </Steps>
        </Section>

        <Section id="claims" title="Claims">
          <Reference rows={claimRows} label="身分簽章的 claims" />
          <p className="text-[14px] text-muted-foreground">
            JWS 標頭為 <C>{'{"alg":"ES256","kid":"…","typ":"JWT"}'}</C>；<C>kid</C> 是金鑰的 RFC
            7638 thumbprint。
          </p>
        </Section>

        <Section id="examples" title="程式碼範例">
          <p>
            每個範例都是可直接執行的最小服務，Keyway
            的測試會用本機產生的金鑰組實際執行它們。環境變數 <C>APP_HOST</C> 是你的路由網址。
          </p>
          <CodeTabs samples={samples} value={language} onChange={setLanguage} />
        </Section>

        <Section id="rotation" title="金鑰輪替">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              金鑰每 30 天自動輪替。新金鑰先出現在金鑰組中，10
              分鐘後閘道才開始用它簽章；舊金鑰在新金鑰啟用後仍公開 24 小時。依標準快取（5
              分鐘）的應用不會遇到未知 <C>kid</C>。
            </li>
            <li>
              疑似外洩時管理員會緊急輪替：立即換新，並把舊金鑰從金鑰組移除。請務必實作「未知{" "}
              <C>kid</C> 時重新取得」。
            </li>
            <li>不要把公鑰寫死在程式或設定檔中。</li>
          </ul>
        </Section>

        <Section id="security" title="安全須知">
          <Checklist
            items={[
              [
                "先驗證，再相信",
                "沒有驗證簽章前，不要依據任何 X-Auth-Request-* 標頭做授權。服務若被其他途徑連到（同網段、port-forward、設定錯誤），這些標頭可以任意偽造。",
              ],
              [
                "檢查 aud",
                "每份簽章只對一條路由有效。不檢查的話，另一個應用收到的簽章可以拿來冒用你的應用。",
              ],
              ["檢查 exp，容許少量時鐘誤差", "約 5 秒即可；伺服器請開啟 NTP。"],
              ["固定演算法", "只接受 ES256。"],
              [
                "不要直接對外暴露服務",
                "只接受閘道（Traefik）的連線，例如以防火牆或 Kubernetes NetworkPolicy 限制來源。",
              ],
              [
                "權杖請求",
                "以存取權杖通過的請求帶 token_id 與 token_kind。服務權杖沒有帳號（沒有 sub），由應用決定它能做什麼；權杖本身不會轉給應用。",
              ],
              [
                "權限即時性",
                "角色變更約一秒內反映到閘道，但已簽出的簽章最長 60 秒內仍帶舊角色。高風險操作請在應用內另行確認。",
              ],
            ]}
          />
        </Section>

        <Section id="demo" title="範例應用">
          <p>
            範例應用（whoami）顯示閘道轉給它的身分、簽章驗證結果與原因、解碼後的 claims
            及收到的身分標頭，並提供 <C>GET /api/whoami</C>。原始碼在 Keyway repo 的{" "}
            <C>examples/whoami/</C>。
          </p>
          <a
            href={`https://${EXAMPLE_HOST}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 font-mono text-[15px] font-semibold"
          >
            {EXAMPLE_HOST}
            <ArrowUpRight className="size-4 opacity-60" aria-hidden />
          </a>
        </Section>

        <Section id="troubleshooting" title="疑難排解">
          <Reference
            label="常見問題"
            rows={[
              {
                name: "沒有 X-Keyway-Identity",
                text: "路徑是公開的；或請求沒有經過閘道；或閘道 agent 尚未更新到支援身分簽章的版本。",
              },
              {
                name: "aud 不符",
                text: "APP_HOST 設成別的網址，或同一個服務掛在多條路由下（每條路由各自設定）。",
              },
              { name: "簽章不符", text: "標頭被中間代理改寫或截斷，或用錯金鑰組網址。" },
              { name: "未知 kid", text: "金鑰剛緊急輪替；讓程式在未知 kid 時重新取得金鑰組。" },
              { name: "已過期", text: "伺服器時鐘偏差；檢查 NTP，或給約 5 秒容許誤差。" },
              {
                name: "名稱是 %E8%A8%B1…",
                text: "X-Auth-Request-Name 是 percent-encoded，需要解碼；或改讀簽章裡的 name。",
              },
            ]}
          />
        </Section>
      </article>
      <TableOfContents items={sections} variant="aside" />
    </div>
  );
}
