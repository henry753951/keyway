import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Compass } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { TourLink, tours, useTourActive, useTourAvailable, type TourId } from "@/features/tours";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { CeremonyOverlay, CloseButton, dialogTitle } from "@/ui/full-screen";
import { getOnboarding, saveOnboarding, type SaveProgress } from "./client";

const queryKey = ["me", "onboarding"] as const;

/** A dismissed guide remains available from the app directory menu. */
export function useGettingStarted() {
  const available: Record<TourId, boolean> = {
    "app.add": useTourAvailable("app.add"),
    "announce.post": useTourAvailable("announce.post"),
  };
  const offered = tours.filter((tour) => available[tour.id]);
  const touring = useTourActive();
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const progress = useQuery({
    queryKey,
    queryFn: ({ signal }) => getOnboarding(signal),
    enabled: offered.length > 0,
  });
  const save = useMutation({ mutationFn: saveOnboarding });
  const visible = offered.length > 0 && !touring;
  const showCard = visible && progress.data?.show;
  const close = () => setOpen(false);
  function record(outcome: SaveProgress["outcome"]) {
    if (!progress.data || save.isPending) return;
    save.mutate(
      { version: progress.data.version, outcome },
      {
        onSuccess(saved) {
          void client.cancelQueries({ queryKey });
          client.setQueryData(queryKey, saved);
          close();
        },
        onError(error) {
          if (error instanceof ApiError && error.status === 409) {
            toast.error("導覽已更新，請再試一次。");
            void progress.refetch();
          } else toast.error("導覽進度未儲存，請再試一次。");
        },
      },
    );
  }

  return {
    menu: visible && (
      <DropdownMenuItem onSelect={() => setOpen(true)}>
        <Compass aria-hidden />
        開始使用
      </DropdownMenuItem>
    ),
    card: showCard && (
      <ul className="mb-4" aria-label="使用導覽">
        <Callout
          icon={<Compass />}
          title="開始使用"
          detail={offered.map((tour) => tour.title).join("、")}
          onOpen={() => setOpen(true)}
          dismissLabel="略過使用導覽"
          onDismiss={() => record("dismissed")}
        />
      </ul>
    ),
    screen: (
      <CeremonyOverlay open={visible && open} busy={save.isPending} onCancel={close}>
        <Guide
          offered={offered}
          busy={save.isPending}
          close={close}
          complete={
            progress.data && progress.data.outcome !== "completed"
              ? () => record("completed")
              : undefined
          }
        />
      </CeremonyOverlay>
    ),
  };
}

function Guide({
  offered,
  busy,
  close,
  complete,
}: {
  offered: typeof tours;
  busy: boolean;
  close: () => void;
  complete?: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <div className="min-h-full pb-[calc(2rem+env(safe-area-inset-bottom))]">
      {!busy && <CloseButton label="稍後" onClick={close} />}
      <div className="mx-auto w-full max-w-xl px-4 pt-[calc(3.5rem+env(safe-area-inset-top))] sm:px-6">
        {dialogTitle(
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-[32px] leading-tight font-bold tracking-tight outline-none sm:text-[40px]"
          >
            開始使用
          </h1>,
        )}
        <p className="mt-1 text-[16px] text-muted-foreground">選一項，帶你做一次。</p>
        <ul
          className="mt-8 divide-y divide-border overflow-hidden group-surface bg-card"
          inert={busy}
        >
          {offered.map((tour) => (
            <li key={tour.id} className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-medium">{tour.title}</span>
                <span className="block text-[14px] text-muted-foreground">{tour.summary}</span>
              </span>
              <TourLink id={tour.id} variant="ghost" className="h-11 shrink-0 px-3" onStart={close}>
                開始<span className="sr-only">{tour.title}</span>
              </TourLink>
            </li>
          ))}
        </ul>
        <Button className="mt-6 w-full rounded-full" pending={busy} onClick={complete ?? close}>
          {complete ? "完成" : "關閉"}
        </Button>
      </div>
    </div>
  );
}
