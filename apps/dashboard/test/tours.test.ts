import { expect, test } from "bun:test";
import { isTourId, tourIds, tours } from "../src/features/tours/catalog";
import {
  advance,
  begin,
  pathMatches,
  stepLabel,
  tourFromSearch,
  validateTours,
  type TourDef,
} from "../src/features/tours/model";

const demo: TourDef = {
  id: "demo",
  title: "示範",
  summary: "一個示範",
  start: "/things",
  steps: [
    { anchor: "new", title: "按新增", until: { kind: "path", match: "/things/new" } },
    { anchor: "kind", title: "選種類", until: { kind: "click" } },
    {
      anchor: "extra",
      title: "可選的",
      optional: true,
      until: { kind: "visible", anchor: "sheet" },
    },
    { anchor: "sheet", title: "填好送出", until: { kind: "gone" } },
    { anchor: "page", title: "看一下", until: { kind: "next" } },
  ],
};

test("every shipped tour is well formed, with the documented ids", () => {
  expect(validateTours(tours)).toEqual([]);
  expect(tours.map((tour) => tour.id)).toEqual([...tourIds]);
  expect(isTourId("app.add")).toBe(true);
  expect(isTourId("nope")).toBe(false);
});

test("only members and administrators can launch all supported workflows", () => {
  expect(tourIds).toEqual(["app.add", "guest.invite", "announce.post"]);
  for (const tour of tours) {
    expect(tour.available?.({ roles: ["admin"] })).toBe(true);
    expect(tour.available?.({ roles: ["member"] })).toBe(true);
    expect(tour.available?.({ roles: [] })).toBe(false);
  }
});

const visit = (pathname: string) => ({ type: "path", pathname }) as const;

test("the chooser is a direct link, and going back rewinds the tour", () => {
  const add = tours.find((tour) => tour.id === "app.add")!;
  const choose = advance(add, begin(add), visit("/services/apps/new"));
  expect(choose.index).toBe(1);
  for (const kind of ["bookmark", "sso", "route"]) {
    const form = advance(add, choose, visit("/services/apps/new/" + kind));
    expect(form.index).toBe(2);
    expect(advance(add, begin(add), visit("/services/apps/new/" + kind))).toEqual(form);
    expect(advance(add, form, visit("/services/apps/new"))).toEqual(choose);
    expect(advance(add, form, { type: "success", id: add.id }).status).toBe("done");
    expect(advance(add, form, visit(add.start)).status).toBe("ended");
    expect(advance(add, form, visit("/services/apps/a/existing")).status).toBe("ended");
  }
});

test("only a successful new post completes the announcement tour", () => {
  const post = tours.find((tour) => tour.id === "announce.post")!;
  const editor = advance(post, begin(post), visit("/announcements/new"));
  expect(editor.index).toBe(1);
  expect(advance(post, editor, { type: "success", id: "app.add" })).toBe(editor);
  expect(advance(post, editor, { type: "gone", anchor: "announce-submit" })).toBe(editor);
  expect(advance(post, editor, visit("/announcements/a/existing")).status).toBe("ended");
  const cancelled = advance(post, editor, visit("/announcements"));
  expect(cancelled.status).toBe("ended");
  expect(advance(post, cancelled, { type: "success", id: post.id })).toBe(cancelled);
  expect(advance(post, editor, { type: "success", id: post.id }).status).toBe("done");
});

test("a step finishes on its own event only", () => {
  let state = begin(demo);
  state = advance(demo, state, { type: "click", anchor: "new" });
  expect(state.index).toBe(0);
  state = advance(demo, state, { type: "path", pathname: "/things/new" });
  expect(state.index).toBe(1);
  state = advance(demo, state, { type: "click", anchor: "other" });
  expect(state.index).toBe(1);
  state = advance(demo, state, { type: "click", anchor: "kind" });
  expect(state.index).toBe(2);
  state = advance(demo, state, { type: "visible", anchor: "sheet" });
  expect(state.index).toBe(3);
  state = advance(demo, state, { type: "gone", anchor: "sheet" });
  expect(state.index).toBe(4);
  expect(stepLabel(demo, state)).toBe("示範 · 第 5 步，共 5 步");
  state = advance(demo, state, { type: "next" });
  expect(state.status).toBe("done");
});

test("going ahead of the tour jumps to the step after the one done", () => {
  const state = advance(demo, begin(demo), { type: "visible", anchor: "sheet" });
  expect(state.index).toBe(3);
  // An explanation step is never skipped to by its 下一步.
  expect(advance(demo, begin(demo), { type: "next" }).index).toBe(0);
});

test("a later step's control showing up moves the tour there", () => {
  const atKind = { ...begin(demo), index: 1 };
  expect(advance(demo, atKind, { type: "show", anchor: "sheet" }).index).toBe(3);
  // Never backwards, never to an unknown control.
  expect(advance(demo, { ...begin(demo), index: 3 }, { type: "show", anchor: "kind" }).index).toBe(
    3,
  );
  expect(advance(demo, atKind, { type: "show", anchor: "nope" })).toBe(atKind);
});

test("完成 ends a tour whose remaining steps are all optional", () => {
  const twoOptional: TourDef = {
    ...demo,
    steps: [
      { anchor: "a", title: "看一下", until: { kind: "next" } },
      { anchor: "b", title: "可選的", optional: true, until: { kind: "click" } },
    ],
  };
  expect(advance(twoOptional, begin(twoOptional), { type: "finish" }).status).toBe("done");
  // Not while a required step remains.
  const atFirst = begin(demo);
  expect(advance(demo, atFirst, { type: "finish" })).toBe(atFirst);
});

test("a missing optional control skips; a missing required one ends as lost", () => {
  const atOptional = { ...begin(demo), index: 2 };
  expect(advance(demo, atOptional, { type: "timeout" }).index).toBe(3);
  expect(advance(demo, begin(demo), { type: "timeout" }).status).toBe("lost");
});

test("ending is always possible; a finished tour ignores events", () => {
  const ended = advance(demo, begin(demo), { type: "end" });
  expect(ended.status).toBe("ended");
  expect(advance(demo, ended, { type: "path", pathname: "/things/new" })).toBe(ended);
});

test("path rules: prefixes stop at segment boundaries; patterns are tested", () => {
  expect(pathMatches("/things/new", "/things/new")).toBe(true);
  expect(pathMatches("/things/new", "/things/new/route")).toBe(true);
  expect(pathMatches("/things/new", "/things/newer")).toBe(false);
  expect(pathMatches(/^\/a\/[^/]+$/, "/a/1")).toBe(true);
});

test("validation reports size, duplicates and long copy", () => {
  const bad: TourDef = {
    ...demo,
    steps: [{ anchor: "Bad Anchor", title: "x", body: "很".repeat(41), until: { kind: "next" } }],
  };
  const problems = validateTours([bad, bad]);
  expect(problems).toContain("demo: duplicate id");
  expect(problems).toContain("demo: 1 steps (2–6)");
  expect(problems).toContain("demo#1: anchor");
  expect(problems).toContain("demo#1: title length");
  expect(problems).toContain("demo#1: body longer than a line");
});

test("?tour= accepts ids only", () => {
  expect(tourFromSearch("?tour=app.add&x=1")).toBe("app.add");
  expect(tourFromSearch("?tour=<script>")).toBeNull();
  expect(tourFromSearch("")).toBeNull();
});

test("guest invitation follows the route and sheet and waits for a real save", () => {
  const invite = tours.find((tour) => tour.id === "guest.invite")!;
  const path = invite.start + "/a/example";
  let step = begin(invite);
  for (const [index, ending] of ["", "/access", "/access/externals", "/access/guests"].entries()) {
    step = advance(invite, step, visit(path + ending));
    expect(step.index).toBe(index + 1);
  }
  const sheet = advance(invite, step, { type: "visible", anchor: "externals-sheet" });
  expect(sheet.index).toBe(5);
  expect(advance(invite, sheet, visit(path + "/access/guests"))).toBe(sheet);
  expect(advance(invite, sheet, visit(path + "/access"))).toEqual({ ...sheet, index: 2 });
  expect(advance(invite, sheet, { type: "gone", anchor: "externals-sheet" })).toBe(sheet);
  expect(advance(invite, sheet, { type: "success", id: "announce.post" })).toBe(sheet);
  expect(advance(invite, sheet, { type: "success", id: invite.id }).status).toBe("done");
  const cancelled = advance(invite, sheet, { type: "end" });
  expect(advance(invite, cancelled, { type: "success", id: invite.id }).status).toBe("ended");
});
