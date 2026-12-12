import { m, useReducedMotion } from "motion/react";
import { Fragment, useEffect, useRef, useState, type ClipboardEvent } from "react";
import { cn } from "@/ui/lib/utils";
import { normaliseOtp, otpGroups } from "./otp-code";

/**
 * Back to the code field after 重新寄送 or a refused code: the pressed control or the field was
 * disabled meanwhile, so focus fell to the page. After the re-render, when it is enabled again;
 * digits still there are selected, so typing replaces them.
 */
export function refocusCode(id: string) {
  window.requestAnimationFrame(() => {
    const field = document.getElementById(id);
    if (!(field instanceof HTMLInputElement)) return;
    field.focus({ preventScroll: true });
    field.select();
  });
}

/**
 * A numeric code (8 digits by default) in one soft field.
 *
 * The field is a single real, visible <input> that covers the whole control and takes every
 * pointer event, so a right-click opens the input's own context menu (AutoFill → a password
 * manager's one-time code), inline password-manager icons attach to it, and iOS offers the
 * code from Messages or Mail. Its own text is transparent; the digits, slot marks and caret
 * are drawn by an aria-hidden layer underneath with `pointer-events: none`, grouped 4 + 4.
 *
 * Sizes follow the container (container query units), not the viewport, so the code stays on
 * one line down to a 320px phone inside a bottom sheet, and nothing moves while typing.
 */
export function OtpInput({
  id,
  value,
  onChange,
  length = 8,
  disabled,
  invalid,
  name = "one-time-code",
  label = `${length} 位數驗證碼`,
  kind = "numeric",
  focusOnMount = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  invalid?: boolean;
  name?: string;
  label?: string;
  /** Device codes (e.g. WDJB-MJHT) also take letters, upper-cased. */
  kind?: "numeric" | "alphanumeric";
  /** Focus the field when it appears (the step right after a code was sent). */
  focusOnMount?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [selection, setSelection] = useState<[number, number]>([0, 0]);
  const scope = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // After the step's own slide has started: the field is in place, the page does not jump.
    if (focusOnMount) field.current?.focus({ preventScroll: true });
  }, [focusOnMount]);
  const reduced = useReducedMotion();
  // Digits that arrive together (paste, autofill) settle one after another: remember how
  // many were there before this change (state adjusted during render, not a ref).
  const [previous, setPrevious] = useState(value);
  const [arrivedFrom, setArrivedFrom] = useState(value.length);
  if (previous !== value) {
    setPrevious(value);
    setArrivedFrom(value.startsWith(previous) ? previous.length : 0);
  }

  useEffect(() => {
    if (!invalid || reduced || !scope.current) return;
    // A plain Web Animation: the shake needs no animation library in the sign-in chunk.
    scope.current.animate(
      [0, -7, 6, -4, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
      { duration: 380, easing: "ease-out" },
    );
  }, [invalid, reduced]);

  const complete = value.length === length;
  const active = focused && !complete ? value.length : -1;
  const [selStart, selEnd] = selection;
  const ranged = focused && selEnd > selStart;
  const groups = otpGroups(length);

  function update(raw: string) {
    onChange(normaliseOtp(raw, length, kind));
  }

  /** Typing always continues at the end; a deliberate range (select all) is kept. */
  function keepCaretAtEnd(input: HTMLInputElement) {
    const start = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? 0;
    if (start === end && start !== input.value.length) {
      input.setSelectionRange(input.value.length, input.value.length);
    }
    setSelection([input.selectionStart ?? 0, input.selectionEnd ?? 0]);
  }

  function paste(event: ClipboardEvent<HTMLInputElement>) {
    // maxLength would cut "1234 5678" to "1234 567" before onChange sees it.
    event.preventDefault();
    const input = event.currentTarget;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    update(
      input.value.slice(0, start) + event.clipboardData.getData("text") + input.value.slice(end),
    );
  }

  let slot = 0;
  return (
    <div className="@container w-full min-w-0">
      <div ref={scope} className={cn("relative", disabled && "opacity-60")}>
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-0 flex items-center justify-center gap-[clamp(1rem,7cqi,2.25rem)] rounded-[clamp(0.875rem,4cqi,1.125rem)] bg-card px-[clamp(0.5rem,3cqi,1rem)] ring-1 ring-foreground/10 transition-[box-shadow] duration-200 ring-inset",
            focused && "ring-2 ring-ring/60",
            complete && !invalid && "ring-primary/35",
            invalid && "ring-2 ring-destructive/55",
          )}
        >
          {groups.map((size, group) => (
            <div
              key={group}
              className="grid h-full grid-flow-col auto-cols-[clamp(1.375rem,8.5cqi,2.5rem)]"
            >
              {Array.from({ length: size }, () => {
                const index = slot++;
                const digit = value[index];
                const selected = ranged && index >= selStart && index < selEnd;
                return (
                  <Fragment key={index}>
                    <span className="relative grid h-full min-w-0 place-items-center">
                      {selected && (
                        <span className="absolute inset-x-[8%] inset-y-[22%] rounded-md bg-ring/20" />
                      )}
                      {digit ? (
                        <m.span
                          // Keyed by position and digit, so each new digit settles in once.
                          key={`${index}-${digit}`}
                          initial={reduced ? false : { opacity: 0, y: "0.3em", scale: 0.85 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{
                            type: "spring",
                            stiffness: 520,
                            damping: 30,
                            delay: Math.max(0, index - arrivedFrom) * 0.03,
                          }}
                          className="relative font-mono text-[clamp(1.25rem,6.4cqi,1.75rem)] leading-none font-semibold text-foreground tabular-nums"
                        >
                          {digit}
                        </m.span>
                      ) : (
                        <span
                          className={cn(
                            "absolute bottom-[26%] h-[3px] w-[42%] rounded-full bg-foreground/15 transition-[background-color,width] duration-200",
                            index === active && "w-[56%] bg-ring",
                            invalid && "bg-destructive/40",
                          )}
                        />
                      )}
                      {index === active && !ranged && (
                        <span className="absolute h-[38%] w-0.5 animate-[otp-caret_1.1s_steps(1)_infinite] rounded-full bg-foreground motion-reduce:animate-none" />
                      )}
                    </span>
                  </Fragment>
                );
              })}
            </div>
          ))}
        </div>
        <input
          ref={field}
          id={id}
          name={name}
          required
          type="text"
          inputMode={kind === "numeric" ? "numeric" : "text"}
          autoCapitalize={kind === "numeric" ? undefined : "characters"}
          pattern={kind === "numeric" ? `[0-9]{${length}}` : `[A-Za-z0-9]{${length}}`}
          minLength={length}
          maxLength={length}
          autoComplete={kind === "numeric" ? "one-time-code" : "off"}
          autoCorrect="off"
          spellCheck={false}
          aria-label={label}
          value={value}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          onFocus={(event) => {
            setFocused(true);
            keepCaretAtEnd(event.currentTarget);
          }}
          onBlur={() => setFocused(false)}
          onSelect={(event) => keepCaretAtEnd(event.currentTarget)}
          onPaste={paste}
          onChange={(event) => update(event.target.value)}
          // Visible and full size (password managers skip invisible fields); only its glyphs
          // are transparent. 16px keeps iOS from zooming in on focus.
          className="otp-field relative block h-[clamp(3.25rem,15cqi,4rem)] w-full min-w-0 cursor-text rounded-[clamp(0.875rem,4cqi,1.125rem)] bg-transparent px-4 text-base text-transparent caret-transparent outline-none selection:bg-transparent disabled:cursor-not-allowed"
        />
      </div>
    </div>
  );
}
