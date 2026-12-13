import {
  KeyRound,
  Server,
  ShieldCheck,
  SquareArrowOutUpRight,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { kindName } from "./app-kinds";
import type { NewKind } from "./views";

type Point = { x: number; y: number };

type SceneNode = {
  id: "visitor" | "app" | "account" | "gate";
  at: Point;
  label: string;
  sub?: string;
  icon: "visitor" | "site" | "service" | "account" | "gate";
  tone?: "gate";
  /** Box width in px. */
  width: { wide: number; compact: number };
};

type SceneEdge = {
  id: string;
  /** The line draws in from here. */
  from: SceneNode["id"];
  to: SceneNode["id"];
  dashed?: boolean;
  label?: string;
};

type Scene = {
  id: "bookmark" | "sso" | "route-address";
  /** For screen readers: the picture in words. */
  label: string;
  nodes: SceneNode[];
  edges: SceneEdge[];
  /** 可轉送網段, in percent of the band. */
  zone?: { left: number; top: number; right: number; bottom: number };
  /** The dot's way, node by node; it waits before `pause` (an index into `path`). */
  path: SceneNode["id"][];
  pause?: number;
};

const box = { wide: 112, compact: 148 };

function sceneOf(kind: NewKind, compact: boolean): Scene {
  // One place per node and layout: [wide, compact].
  const spot = (wide: Point, narrow: Point) => (compact ? narrow : wide);
  const visitor: SceneNode = {
    id: "visitor",
    at: spot({ x: 10, y: 55 }, { x: 50, y: 8 }),
    label: "訪客",
    icon: "visitor",
    width: { wide: 80, compact: 108 },
  };
  if (kind === "bookmark")
    return {
      id: "bookmark",
      label: "訪客直接開啟網站，不經過 Keyway。",
      nodes: [
        visitor,
        {
          id: "app",
          at: spot({ x: 80, y: 55 }, { x: 50, y: 50 }),
          label: "網站",
          sub: "不經 Keyway",
          icon: "site",
          width: box,
        },
      ],
      edges: [{ id: "in", from: "visitor", to: "app", label: "開啟連結" }],
      path: ["visitor", "app"],
    };
  if (kind === "sso")
    return {
      id: "sso",
      label: "訪客打開服務，服務向 Keyway 帳號確認身分。",
      nodes: [
        visitor,
        {
          id: "app",
          at: spot({ x: 48, y: 55 }, { x: 50, y: 40 }),
          label: "服務",
          sub: "自己檢查登入",
          icon: "service",
          width: box,
        },
        {
          id: "account",
          at: spot({ x: 84, y: 55 }, { x: 50, y: 78 }),
          label: "Keyway",
          sub: "帳號",
          icon: "account",
          width: box,
        },
      ],
      edges: [
        { id: "in", from: "visitor", to: "app" },
        { id: "check", from: "app", to: "account", dashed: true, label: "確認身分" },
      ],
      path: ["visitor", "app", "account", "app"],
    };

  const gate: SceneNode = {
    id: "gate",
    at: spot({ x: 33, y: 55 }, { x: 50, y: 34 }),
    label: "入口",
    sub: "存取保護",
    icon: "gate",
    tone: "gate",
    width: box,
  };
  return {
    id: "route-address",
    label: "入口檢查存取規則，再連到你的服務。",
    nodes: [
      visitor,
      gate,
      {
        id: "app",
        at: spot({ x: 70, y: 55 }, { x: 50, y: 67 }),
        label: "你的服務",
        sub: "位址與連接埠",
        icon: "service",
        width: box,
      },
    ],
    edges: [
      { id: "in", from: "visitor", to: "gate" },
      { id: "out", from: "gate", to: "app" },
    ],
    zone: compact
      ? { left: 6, top: 20, right: 94, bottom: 82 }
      : { left: 20, top: 24, right: 87, bottom: 88 },
    path: ["visitor", "gate", "app"],
    pause: 1,
  };
}

const glide = { type: "spring", duration: 0.5, bounce: 0 } as const;
const draw = { duration: 0.4, ease: [0.22, 1, 0.36, 1], delay: 0.12 } as const;
const fadeOut = { duration: 0.14 } as const;
const instant = { duration: 0 } as const;

const icons: Record<SceneNode["icon"], LucideIcon> = {
  visitor: UserRound,
  site: SquareArrowOutUpRight,
  service: Server,
  account: KeyRound,
  gate: ShieldCheck,
};

/** Dots run only while the stage is on screen and the tab is visible. */
function useLive(ref: RefObject<HTMLElement | null>) {
  const [visible, setVisible] = useState(true);
  const [shown, setShown] = useState(
    () => typeof document === "undefined" || document.visibilityState === "visible",
  );
  useEffect(() => {
    const onChange = () => setShown(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onChange);
    const node = ref.current;
    const observer =
      node && typeof IntersectionObserver === "function"
        ? new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)))
        : null;
    if (node) observer?.observe(node);
    return () => {
      document.removeEventListener("visibilitychange", onChange);
      observer?.disconnect();
    };
  }, [ref]);
  return visible && shown;
}

const pct = (value: number) => `${value}%`;

export function AppKindPicture({
  kind,
  compact,
  note,
}: {
  kind: NewKind;
  /** Phones: the picture runs top to bottom. */
  compact: boolean;
  /** Under the picture: the scene's one line, with its ⓘ. */
  note: ReactNode;
}) {
  const reduced = Boolean(useReducedMotion());
  const scene = sceneOf(kind, compact);
  const box = useRef<HTMLDivElement>(null);
  const live = useLive(box);
  const at = (id: string) => scene.nodes.find((node) => node.id === id)!.at;
  const move = reduced ? instant : glide;

  return (
    <div ref={box} className="flex flex-col">
      <div
        className={cn("relative", compact ? "h-[22rem]" : "h-56")}
        aria-hidden
        // The scene's id, for tests and for the tours waiting on a choice.
        data-scene={scene.id}
      >
        <AnimatePresence initial={false}>
          {scene.zone && <Zone key="zone" zone={scene.zone} reduced={reduced} />}
        </AnimatePresence>

        {/* Lines under the boxes, in a 100 × 100 box stretched to the band. */}
        <svg
          className="absolute inset-0 size-full overflow-visible"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <AnimatePresence initial={false}>
            {scene.edges.map((edge) => {
              const from = at(edge.from);
              const to = at(edge.to);
              return (
                <m.line
                  key={edge.id}
                  // A new line starts as a point at its source, then draws to its target.
                  initial={
                    reduced ? false : { x1: from.x, y1: from.y, x2: from.x, y2: from.y, opacity: 1 }
                  }
                  animate={{
                    x1: from.x,
                    y1: from.y,
                    x2: to.x,
                    y2: to.y,
                    opacity: 1,
                    transition: reduced ? instant : { default: move, x2: draw, y2: draw },
                  }}
                  exit={{ opacity: 0, transition: reduced ? instant : fadeOut }}
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={1.5}
                  strokeLinecap="round"
                  strokeDasharray={edge.dashed ? "5 5" : undefined}
                  className="stroke-muted-foreground/50"
                />
              );
            })}
          </AnimatePresence>
        </svg>

        <AnimatePresence initial={false}>
          {scene.edges.map((edge) => {
            if (!edge.label) return null;
            const from = at(edge.from);
            const to = at(edge.to);
            const t = 0.5;
            const spot = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
            return (
              <m.span
                key={`mark-${edge.id}`}
                initial={reduced ? false : { opacity: 0, left: pct(spot.x), top: pct(spot.y) }}
                animate={{
                  opacity: 1,
                  left: pct(spot.x),
                  top: pct(spot.y),
                  transition: reduced ? instant : { ...move, opacity: { ...draw, delay: 0.3 } },
                }}
                exit={{ opacity: 0, transition: reduced ? instant : fadeOut }}
                className="absolute z-[15] size-0"
              >
                <span
                  className={cn(
                    "absolute rounded-full bg-card px-1.5 text-[12px] whitespace-nowrap text-muted-foreground",
                    compact
                      ? "top-0 left-3 -translate-y-1/2"
                      : "bottom-1.5 left-0 -translate-x-1/2",
                  )}
                >
                  {edge.label}
                </span>
              </m.span>
            );
          })}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {scene.nodes.map((node) => (
            <Box key={node.id} node={node} compact={compact} reduced={reduced} />
          ))}
        </AnimatePresence>

        {!reduced && live && (
          <Packet key={scene.id} points={scene.path.map(at)} pause={scene.pause} />
        )}
      </div>
      <div className="relative flex min-h-[2lh] items-start justify-center pt-3 text-center text-[13px] leading-snug text-muted-foreground sm:min-h-[1lh] sm:text-[14px]">
        <AnimatePresence initial={false} mode="popLayout">
          <m.div
            key={scene.id}
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduced ? instant : { duration: 0.16 }}
            aria-live="polite"
          >
            {note}
          </m.div>
        </AnimatePresence>
      </div>
      <p className="sr-only">{`${kindName[kind]}：${scene.label}`}</p>
    </div>
  );
}

/** 可轉送網段: a dashed area that grows or shrinks with the choice. */
function Zone({ zone, reduced }: { zone: NonNullable<Scene["zone"]>; reduced: boolean }) {
  const place = {
    left: pct(zone.left),
    top: pct(zone.top),
    width: pct(zone.right - zone.left),
    height: pct(zone.bottom - zone.top),
  };
  return (
    <m.div
      initial={reduced ? false : { ...place, opacity: 0 }}
      animate={{ ...place, opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={reduced ? instant : glide}
      className="absolute rounded-[18px] border-[1.5px] border-dashed border-muted-foreground/35 bg-foreground/[0.025]"
    >
      <span className="absolute top-2 left-3 text-[12px] leading-none font-medium text-muted-foreground">
        可轉送網段
      </span>
    </m.div>
  );
}

function Box({ node, compact, reduced }: { node: SceneNode; compact: boolean; reduced: boolean }) {
  const Icon = icons[node.icon];
  const place = { left: pct(node.at.x), top: pct(node.at.y) };
  return (
    <m.div
      // Enters where it stands; only its opacity and scale change.
      initial={reduced ? false : { ...place, opacity: 0, scale: 0.94 }}
      animate={{ ...place, opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, transition: reduced ? instant : fadeOut }}
      transition={reduced ? instant : glide}
      style={{ width: compact ? node.width.compact : node.width.wide }}
      className={cn(
        "absolute z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-[14px] px-2.5 py-2 text-left",
        node.tone === "gate"
          ? "bg-[color-mix(in_oklab,var(--color-primary)_11%,var(--color-card))] ring-1 ring-primary/45"
          : "bg-muted",
      )}
    >
      <Icon
        className={cn(
          "size-4 shrink-0",
          node.tone === "gate" ? "text-primary" : "text-muted-foreground",
        )}
        aria-hidden
      />
      {/* A box that becomes another thing (網站 → 服務) fades its words in. */}
      <m.span
        key={node.label}
        initial={reduced ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={reduced ? instant : { duration: 0.2, delay: 0.1 }}
        className="min-w-0"
      >
        <span className="block truncate text-[14px] leading-tight font-semibold">{node.label}</span>
        {node.sub && (
          <span className="block truncate text-[12px] leading-tight text-muted-foreground">
            {node.sub}
          </span>
        )}
      </m.span>
    </m.div>
  );
}

/**
 * The dot: visitor → … → service along the lines, under the boxes. At the 入口 (`pause`) it
 * waits a moment, then goes on; a rest before the next run. It starts once the scene settled.
 */
function Packet({ points, pause }: { points: Point[]; pause?: number }) {
  const frames: Point[] = [];
  points.forEach((point, index) => {
    if (index === pause && index > 0) {
      // Just short of the 入口, twice: the wait.
      const from = points[index - 1]!;
      const near = { x: from.x + (point.x - from.x) * 0.72, y: from.y + (point.y - from.y) * 0.72 };
      frames.push(near, near);
    }
    frames.push(point);
  });
  const legs = frames.length - 1;
  return (
    <m.span
      aria-hidden
      className="absolute z-[5] size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-[0_0_0_4px] shadow-primary/20"
      initial={{ left: pct(frames[0]!.x), top: pct(frames[0]!.y), opacity: 0 }}
      animate={{
        left: frames.map((point) => pct(point.x)),
        top: frames.map((point) => pct(point.y)),
        opacity: frames.map((_, index) => (index === 0 || index === legs ? 0 : 1)),
      }}
      transition={{
        duration: 0.9 + legs * 0.45,
        times: frames.map((_, index) => index / legs),
        ease: "easeInOut",
        repeat: Infinity,
        repeatDelay: 1,
        delay: 0.6,
      }}
    />
  );
}
