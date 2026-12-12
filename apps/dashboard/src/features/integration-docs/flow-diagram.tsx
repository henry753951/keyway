import { ArrowDown, ArrowRight } from "lucide-react";
import { Fragment } from "react";

const steps = [
  { title: "訪客", text: "瀏覽器或權杖用戶端" },
  { title: "Traefik", text: "forwardAuth 詢問閘道，移除訪客自帶的身分標頭" },
  { title: "閘道 agent", text: "記憶體內判斷，簽出 X-Keyway-Identity" },
  { title: "你的服務", text: "以公開金鑰驗證，再使用身分" },
];

/** The request path in four steps; across on wide screens, down on phones. */
export function FlowDiagram() {
  return (
    <figure aria-label="請求經過閘道的流程" className="my-2">
      <ol className="flex flex-col items-stretch gap-1 md:flex-row md:items-center">
        {steps.map((step, index) => (
          <Fragment key={step.title}>
            {index > 0 && (
              <li aria-hidden className="grid place-items-center text-muted-foreground">
                <ArrowDown className="size-4 md:hidden" />
                <ArrowRight className="hidden size-4 md:block" />
              </li>
            )}
            <li className="flex-1 rounded-2xl bg-card px-4 py-3 md:min-h-28">
              <p className="text-[12px] text-muted-foreground">{index + 1}</p>
              <p className="font-semibold">{step.title}</p>
              <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{step.text}</p>
            </li>
          </Fragment>
        ))}
      </ol>
      <figcaption className="mt-2 text-[13px] text-muted-foreground">
        公開金鑰由 Keyway 發布（
        <code className="font-mono">/.well-known/keyway-gateway-keys.json</code>
        ）；每個請求都不需要連到 Keyway。
      </figcaption>
    </figure>
  );
}
