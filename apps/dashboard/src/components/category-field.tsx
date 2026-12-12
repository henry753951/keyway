import { Plus } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Field, settingsInput } from "@/components/settings-page";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const chip = "min-h-11 rounded-full px-4 text-sm transition-colors";

/**
 * The category picker for every kind of entry (書籤, 單一登入, 路由): the shared list as
 * one-tap choices, or a new name. Entries with the same category are listed together.
 */
export function CategoryField({
  id,
  value,
  categories,
  onChange,
  info = "同類別的應用在列表中排在一起。",
}: {
  id: string;
  value: string;
  /** The shared list (see getAppCategories), already in display form. */
  categories: readonly string[];
  onChange: (value: string) => void;
  info?: ReactNode;
}) {
  const [typing, setTyping] = useState(value !== "" && !categories.includes(value));
  const input = useRef<HTMLInputElement>(null);
  return (
    <Field id={typing ? id : undefined} label="類別" info={info}>
      <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
        <legend className="sr-only">類別</legend>
        {categories.map((category) => {
          const on = !typing && value === category;
          return (
            <button
              key={category}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setTyping(false);
                onChange(category);
              }}
              className={cn(
                chip,
                on ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
              )}
            >
              {category}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={typing}
          onClick={() => {
            setTyping(true);
            if (categories.includes(value)) onChange("");
            requestAnimationFrame(() => input.current?.focus());
          }}
          className={cn(
            chip,
            "inline-flex items-center gap-1",
            typing
              ? "bg-primary text-primary-foreground"
              : "bg-card text-muted-foreground hover:bg-muted",
          )}
        >
          <Plus className="size-4" aria-hidden />
          新類別
        </button>
      </fieldset>
      {typing && (
        <Input
          ref={input}
          id={id}
          value={value}
          required
          maxLength={80}
          placeholder="例如：研究工具"
          aria-label="新類別名稱"
          onChange={(event) => onChange(event.target.value)}
          onBlur={(event) => onChange(event.target.value.trim())}
          className={settingsInput}
        />
      )}
    </Field>
  );
}
