import assert from "node:assert/strict";
import test from "node:test";
import { isSameOriginPost } from "../src/idp/same-origin.ts";

const origin = "https://keyway.example.test";

test("form posts are same-origin by Origin, or by fetch metadata when Origin is withheld", () => {
  assert.equal(isSameOriginPost({ origin }, origin), true);
  // Referrer-Policy: no-referrer makes browsers send Origin: null on same-origin form posts.
  assert.equal(isSameOriginPost({ origin: "null", "sec-fetch-site": "same-origin" }, origin), true);
  assert.equal(isSameOriginPost({ "sec-fetch-site": "same-origin" }, origin), true);
  assert.equal(isSameOriginPost({ origin: "null", "sec-fetch-site": "cross-site" }, origin), false);
  assert.equal(isSameOriginPost({ origin: "null", "sec-fetch-site": "same-site" }, origin), false);
  assert.equal(isSameOriginPost({ origin: "null" }, origin), false);
  assert.equal(isSameOriginPost({}, origin), false);
  assert.equal(
    isSameOriginPost({ origin: "https://evil.test", "sec-fetch-site": "same-origin" }, origin),
    false,
  );
});
