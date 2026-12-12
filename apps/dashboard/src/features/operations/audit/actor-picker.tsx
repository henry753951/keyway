import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { getUsers } from "@/api/client";
import { InitialAvatar } from "@/components/initial-avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** Pick one account to filter by: search by name, username or email. */
export function ActorPicker({
  open,
  onOpenChange,
  onPick,
  title = "選擇操作者",
  description = "只顯示這個人做的操作。",
}: {
  title?: string;
  description?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (id: string) => void;
}) {
  const [text, setText] = useState("");
  const query = useDeferredValue(text.trim());
  const found = useQuery({
    queryKey: ["admin", "users", "pick", query],
    queryFn: ({ signal }) => getUsers(query, undefined, signal, { sort: "name" }),
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const people = found.data?.items ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-3 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <label className="relative flex h-11 items-center rounded-full bg-muted/70 focus-within:ring-2 focus-within:ring-ring/40">
          <Search
            className="pointer-events-none absolute left-3.5 size-4 text-muted-foreground"
            aria-hidden
          />
          <span className="sr-only">搜尋成員</span>
          <input
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="搜尋姓名、帳號或 Email"
            className="h-full w-full rounded-full bg-transparent pr-4 pl-10 text-[15px] outline-none placeholder:text-muted-foreground"
          />
        </label>
        <ul aria-label="成員" className="-mx-2 max-h-80 overflow-y-auto">
          {people.map((person) => (
            <li key={person.id}>
              <button
                type="button"
                onClick={() => onPick(person.id)}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <InitialAvatar name={person.displayName} className="size-8 text-xs" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{person.displayName}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    @{person.username}
                  </span>
                </span>
              </button>
            </li>
          ))}
          {found.isSuccess && people.length === 0 && (
            <li className="px-2 py-4 text-sm text-muted-foreground">找不到符合的成員</li>
          )}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
