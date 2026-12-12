/** A small count after a sub-page's label (pending requests). */
export function TabCount({ value }: { value: number }) {
  if (value <= 0) return null;
  return (
    <span className="rounded-full bg-marker px-1.5 text-[11.5px] font-semibold text-foreground tabular-nums">
      {value}
    </span>
  );
}
