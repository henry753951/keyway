import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

type Progress = components["schemas"]["Onboarding"];
export type SaveProgress = components["schemas"]["SaveOnboarding"];

const parse = parseAs(schemas.Onboarding);
const path = "/me/onboarding";
export async function getOnboarding(signal?: AbortSignal): Promise<Progress> {
  return parse(await request(path, { signal }));
}

export async function saveOnboarding(input: SaveProgress): Promise<Progress> {
  const saved = parse(await request(path, jsonBody("PUT", input)));
  // Another tab can have completed the guide before this one dismissed it.
  if (
    saved.version !== input.version ||
    saved.show ||
    !saved.outcome ||
    (input.outcome === "completed" && saved.outcome !== "completed")
  )
    throw new Error("設定未儲存。");
  return saved;
}
