export * from "@/ui/list";
import type { ComponentProps, ReactNode } from "react";
import { Section } from "@/ui/list";

export function InsetGroup({
  footnote,
  inset: _inset,
  ...props
}: ComponentProps<typeof Section> & { footnote?: ReactNode; inset?: boolean }) {
  return <Section {...props} footer={footnote ?? props.footer} />;
}
