import { useEffect, useRef, useState, type ComponentProps } from "react";
import { cn } from "./lib/utils.js";

/**
 * Digits only, without leading zeros: what a whole-number field keeps of what was typed. A lone
 * 0 stays only where 0 is allowed.
 */
export function cleanDigits(text: string, zero = false): string {
  const digits = text.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  return digits === "0" && !zero ? "" : digits;
}

/** The number a field's text stands for, or null when it is empty or out of range. */
export function wholeNumber(text: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
}

/** Why the text is not a number in range, in the field's words; null when it is. */
export function numberProblem(text: string, min: number, max: number): string | null {
  if (text === "") return "必填";
  return wholeNumber(text, min, max) === null
    ? `請輸入 ${min.toLocaleString("en")} 到 ${max.toLocaleString("en")} 之間的整數`
    : null;
}

/**
 * Every whole-number field (ports, limits, order): a text field with the numeric keyboard, not
 * `type="number"`, so it can be empty while editing, never shows a leading zero (「08451」), and
 * keeps only the digits of a paste. The range is checked when the field is left and when its
 * form is submitted (the browser blocks the submit), with the reason under it.
 */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  required = true,
  className,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange" | "type" | "min" | "max"> & {
  /** The digits as typed ("" while empty). */
  value: string;
  onChange: (text: string) => void;
  min: number;
  max: number;
  required?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [checked, setChecked] = useState(false);
  const problem = value === "" && !required ? null : numberProblem(value, min, max);
  // The form's own validation knows it too: a submit stops here and shows the reason.
  useEffect(() => {
    input.current?.setCustomValidity(problem ?? "");
  }, [problem]);
  const shown = checked ? problem : null;
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <input
        {...props}
        ref={input}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(cleanDigits(event.target.value, min === 0))}
        onPaste={(event) => {
          event.preventDefault();
          onChange(cleanDigits(event.clipboardData.getData("text").trim(), min === 0));
        }}
        onBlur={(event) => {
          setChecked(true);
          props.onBlur?.(event);
        }}
        onInvalid={(event) => {
          // Our own line under the field replaces the browser's bubble.
          event.preventDefault();
          setChecked(true);
        }}
        aria-invalid={shown ? true : undefined}
        aria-describedby={shown && props.id ? `${props.id}-problem` : undefined}
        className={cn(className, shown && "text-destructive")}
      />
      {shown && (
        <span
          id={props.id ? `${props.id}-problem` : undefined}
          className="pb-1 text-[13px] text-destructive"
        >
          {shown}
        </span>
      )}
    </span>
  );
}
