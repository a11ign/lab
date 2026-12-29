// #1726: the same browsing-history leak #1106 fixed for `control` also reaches
// `routeChange.announced`/`formChanges[].after`, one hop over. Kept in its own file for the same reason
// `visited-link-state.test.ts` is: it imports only `compareCapture`, so its Acceptance command never
// touches `dataset-paths.mjs` the way `evidence-diff.test.ts` does through its corpus-sampling
// `CORPUS_DIR` -- a corpus-free command a CI job with no fleet and no corpus can still run and trust.
import { test } from "node:test";
import assert from "node:assert/strict";

import { compareCapture } from "./evidence-diff.ts";

test("a route-announcement visited leak alone is not an evidence change (#1726)", () => {
  // MEASURED on the ORIGINAL #1106 repeat pair, re-derived while confirming #1106's own fix:
  // `acceptance-route-changes-title-does-not`'s `bad` variant read `announced: ""` on repeat-1
  // (a11y-worker-8) and `announced: "visited"` on repeat-2 (a11y-worker-7) -- the same leak as #1106's
  // `control`, through `probeRouteChange`'s fallback: no heading changed, so the whole activation-delta
  // announcement is nothing but the just-activated link's own visited state. The identical value also
  // lands in the matching `formChanges[]` entry `probeRouteChange` records (`kind: "route"`).
  const routeBefore = { control: null, titleBefore: "Permits", titleAfter: "Permits",
    headingBefore: "Permits", headingAfter: "Permits", navigated: true, announced: "" };
  const routeAfter = { ...routeBefore, announced: "visited" };
  assert.equal(compareCapture(
    { interaction: { routeChange: routeBefore } },
    { interaction: { routeChange: routeAfter } },
  ).verdict, "SAME", "browsing history is a property of the worker's Edge profile, not of the page");

  const formBefore = { control: "Permits, link", kind: "route", after: "" };
  const formAfter = { ...formBefore, after: "visited" };
  assert.equal(compareCapture(
    { interaction: { formChanges: [formBefore] } },
    { interaction: { formChanges: [formAfter] } },
  ).verdict, "SAME", "the same leak reaches formChanges[].after, the row's second field, on the route entry");
});

test("a non-route formChanges entry keeps 'visited' as real content", () => {
  // The half that stops the exclusion becoming the defect it fixes: only the entry `probeRouteChange`
  // itself wrote (`kind: "route"`) is in scope. A form-submit or toggle probe's `after` reading exactly
  // "visited" (a "Mark as visited" confirmation, say) is real page evidence and must still register.
  const before = { control: "Mark as read, button", kind: "toggle", after: "visited" };
  const after = { ...before, after: "" };
  assert.equal(compareCapture(
    { interaction: { formChanges: [before] } },
    { interaction: { formChanges: [after] } },
  ).verdict, "CHANGED", "'visited' outside a route entry is content, not browsing-history state");
});

test("a visited-announcement leak alongside a real content difference is still CHANGED", () => {
  const routeBefore = { control: null, titleBefore: "Permits", titleAfter: "Permits",
    headingBefore: "Permits", headingAfter: "Permits", navigated: true, announced: "" };
  const routeAfter = { ...routeBefore, announced: "visited", headingAfter: "Other" };
  assert.equal(compareCapture(
    { interaction: { routeChange: routeBefore } },
    { interaction: { routeChange: routeAfter } },
  ).verdict, "CHANGED", "stripping the leaked announcement must not hide an unrelated change on the same object");
});

// A11-1105: `null` is a reading that was not taken and `""` is silence, so the two are different evidence.
const press = (fields: Record<string, unknown>) => ({ interaction: { routeChange:
  { control: "Permits, link", titleBefore: "Permits", titleAfter: "Permits", ...fields } } });

test("a reading that was not taken is never the same as silence (A11-1105)", () => {
  for (const field of ["announced", "nextFocusAfter"]) {
    const unmeasured = press({ [field]: null });
    const silent = press({ [field]: "" });
    assert.equal(compareCapture(silent, unmeasured).verdict, "CHANGED", `${field}: "" to null`);
    assert.equal(compareCapture(unmeasured, silent).verdict, "CHANGED", `${field}: null to ""`);
    assert.equal(compareCapture(unmeasured, press({ [field]: null })).verdict, "SAME", `${field}: null to null`);
  }
  // The visited leak strips to "", which is silence and so still differs from a press never measured.
  assert.equal(compareCapture(press({ announced: null }), press({ announced: "visited" })).verdict, "CHANGED");
});
