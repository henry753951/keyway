import { ListFilter, Search, UserPlus, UsersRound, X } from "lucide-react";
import { useState } from "react";
import { CheckRows, ChoiceRows } from "@/components/choice-rows";
import { InitialAvatar } from "@/components/initial-avatar";
import { InsetGroup, Row, insetControl } from "@/components/inset-group";
import { cn } from "@/lib/utils";
import type { AnnouncementOptions, Audience } from "./client";

/** How many search results show at once; typing narrows it. */
const SHOWN = 6;

/** People matching a search, not chosen yet, at most `SHOWN`. */
export function matchPeople(
  people: AnnouncementOptions["people"],
  chosen: readonly string[],
  query: string,
): AnnouncementOptions["people"] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return people
    .filter(
      (person) =>
        !chosen.includes(person.id) &&
        `${person.displayName} ${person.username}`.toLowerCase().includes(needle),
    )
    .slice(0, SHOWN);
}

/**
 * Who an announcement is for: 所有人, or roles and people. People are chips with ×, added from a
 * search of the active accounts.
 */
export function AudiencePicker({
  options,
  value,
  onChange,
}: {
  options: AnnouncementOptions;
  value: Audience;
  onChange: (value: Audience) => void;
}) {
  const [query, setQuery] = useState("");
  const chosen = value.userIds
    .map((id) => options.people.find((person) => person.id === id))
    .filter((person) => person !== undefined);
  const candidates = matchPeople(options.people, value.userIds, query);
  const addPerson = (id: string) => {
    onChange({ ...value, userIds: [...value.userIds, id] });
    setQuery("");
  };
  const removePerson = (id: string) =>
    onChange({ ...value, userIds: value.userIds.filter((item) => item !== id) });

  return (
    <>
      {options.poster.canAddressAll && (
        <InsetGroup caption="對象">
          <ChoiceRows
            name="announcement-audience"
            value={value.all ? "all" : "some"}
            onChange={(kind) => onChange({ ...value, all: kind === "all" })}
            options={[
              { value: "all", icon: UsersRound, label: "所有人" },
              { value: "some", icon: ListFilter, label: "指定對象", hint: "角色或個別成員" },
            ]}
          />
        </InsetGroup>
      )}
      {!value.all && (
        <>
          <InsetGroup caption="角色" info="有這個角色的人都看得到，之後加入角色的人也看得到。">
            <CheckRows
              options={options.roles.map((role) => ({
                key: role.id,
                label: role.name,
                hint: `${role.members} 人`,
              }))}
              value={value.roleIds}
              onChange={(roleIds) => onChange({ ...value, roleIds })}
            />
          </InsetGroup>
          <InsetGroup caption="成員">
            {chosen.length > 0 && (
              <li className="px-4 py-3">
                <ul aria-label="已選的成員" className="flex flex-wrap gap-2">
                  {chosen.map((person) => (
                    <li
                      key={person.id}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent pr-1 pl-1 text-[14px] text-accent-foreground"
                    >
                      <InitialAvatar name={person.displayName} className="size-6 text-[11px]" />
                      <span className="max-w-[10rem] truncate">{person.displayName}</span>
                      <button
                        type="button"
                        aria-label={`移除 ${person.displayName}`}
                        onClick={() => removePerson(person.id)}
                        className="grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-background/70 hover:text-foreground"
                      >
                        <X className="size-3.5" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            )}
            <li className="flex items-center gap-3 pl-4">
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 [li+li_&]:border-t [li+li_&]:border-border/80">
                <input
                  type="search"
                  aria-label="搜尋成員"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (candidates[0]) addPerson(candidates[0].id);
                    }
                  }}
                  placeholder={chosen.length ? "加入更多成員" : "搜尋姓名或帳號"}
                  autoComplete="off"
                  className={cn(insetControl, "pr-4")}
                />
              </span>
            </li>
            {candidates.map((person) => (
              <Row
                key={person.id}
                leading={<InitialAvatar name={person.displayName} className="size-8 text-xs" />}
                label={person.displayName}
                detail={`@${person.username}`}
                trailing={<UserPlus className="size-4 text-link" aria-hidden />}
                onClick={() => addPerson(person.id)}
              />
            ))}
            {query.trim() && candidates.length === 0 && (
              <li className="px-4 py-3 text-[14px] text-muted-foreground">
                找不到「{query.trim()}」
              </li>
            )}
          </InsetGroup>
        </>
      )}
    </>
  );
}
