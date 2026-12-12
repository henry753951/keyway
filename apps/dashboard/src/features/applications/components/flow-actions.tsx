import { useEffect, useRef } from "react";
import { FlowFooter } from "@/components/flow-dialog";
import { Button } from "@/components/ui/button";
import { tourAnchors } from "@/features/tours/catalog";

/**
 * Reports a create flow's step list and position to its dialog (the progress line). The caller's
 * callback may change every render; it is read through a ref, so only a new step reports.
 */
export function useFlowProgress(
  report: ((progress: { steps: string[]; current: number }) => void) | undefined,
  steps: readonly string[],
  current: number,
) {
  const latest = useRef(report);
  useEffect(() => {
    latest.current = report;
  });
  const key = `${steps.join("\u0000")}#${current}`;
  useEffect(() => {
    const [list = "", index = "0"] = key.split("#");
    latest.current?.({ steps: list.split("\u0000"), current: Number(index) });
  }, [key]);
}

/**
 * A create step's footer in its FlowDialog: the error line, the way back and the primary action.
 * The primary is a submit button for the step's form (`formId`), because the footer sits outside
 * the form in the dialog's frame.
 */
export function FlowActions({
  formId,
  label,
  busy,
  disabled,
  error,
  secondary,
}: {
  formId: string;
  label: string;
  busy: boolean;
  disabled?: boolean;
  error?: string;
  secondary: { label: string; onClick: () => void };
}) {
  return (
    <FlowFooter>
      {error && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          className="h-11 rounded-full"
          onClick={secondary.onClick}
        >
          {secondary.label}
        </Button>
        <Button
          type="submit"
          form={formId}
          data-tour={tourAnchors.appSubmit}
          pending={busy}
          disabled={disabled || busy}
          className="h-11 flex-1 rounded-full"
        >
          {label}
        </Button>
      </div>
    </FlowFooter>
  );
}
