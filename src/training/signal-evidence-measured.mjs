// @ts-check
/**
 * #1497: WAS THE EVIDENCE A SIGNAL READS ACTUALLY MEASURED?
 *
 * `check-signals` calls a case BLIND when its signal does not fire on the bad capture. That verdict is a claim
 * about the SIGNAL -- "it cannot see this fault" -- and it holds only when the evidence the signal reads was
 * measured. Measured on 2026-09-14 (orchestrator's lab reading on #1497): `skip-link-target-replaced`'s bad
 * capture followed the skip link (`control` the skip link, the probe's mark `found: true`) and recorded
 * `routeChange.nextFocusAfter: null` -- the focus read after the Tab failed -- while all six variants on the
 * same page pair measured "News and updates, link, focused, linked". `skipLinkIsInert` makes no claim on a
 * null, by design, so release-gate stage 8 printed BLIND for a signal that had nothing to read. The case had
 * read OK in 30 of the 31 check-signals runs since 2026-09-01.
 *
 * A capture that holds no reading is a HOLE in the corpus, not a defect in the signal, and the gate already
 * has a verdict for holes: NO CAPTURES, printed "uncaptured", which `--require-complete` still fails. So this
 * module answers one question for `checkCase` -- is the bad capture's evidence for this signal unmeasured,
 * and why -- and the verdict stays `check-signals`'s.
 *
 * PURE, AND ITS OWN FILE: a test that imports `check-signals.mjs` reaches `dataset-paths.mjs` and is
 * corpus-charged, so the decision lives where a test can reach it. This module imports nothing.
 *
 * NOT A SECOND COPY OF `skipLinkIsInert`. That predicate says "no claim" for both "not measured" and "focus
 * went somewhere silent"; this separates the one case where the probe demonstrably did its part -- followed
 * a skip link -- and then recorded no reading at all.
 *
 * A11-1105: a press that timed out is the same kind of hole for every signal read from it. The worker records
 * `announced: null` with why, and `""` only for a press that was heard out and said nothing. No signal fires on
 * such a capture, so on a GOOD one the silence proves nothing either (`discriminatingVerdict`).
 */

/**
 * Why the link press was not measured, or null when it was, or when there was nothing to press. It does not ask
 * which link: a press that timed out holds no reading for any signal. A probe that failed outright records no
 * `control`, and its `null` is no reading either.
 * @param {any} capture
 * @returns {string | null}
 */
function unmeasuredPress(capture) {
  const route = capture?.interaction?.routeChange;
  if (route?.announced !== null) return null;
  const tried = route.control ? `pressed ${JSON.stringify(String(route.control))}` : "failed";
  return `the probe ${tried} and recorded no announcement (${route.error ?? "no error recorded"})`;
}

/**
 * Per signal type: why the bad capture's evidence for it was not measured, or null when it was measured, or
 * when the signal does not apply to this capture (which is the signal's own business, not a hole).
 * @type {Readonly<Record<string, (capture: any) => string | null>>}
 */
export const UNMEASURED_EVIDENCE = Object.freeze({
  "link-status-silent": unmeasuredPress,
  "route-title-stale": unmeasuredPress,
  "skip-link-inert": (/** @type {any} */ capture) => {
    const unpressed = unmeasuredPress(capture);
    if (unpressed) return unpressed;
    const route = capture?.interaction?.routeChange;
    // The predicate's own applicability gates: no route probe, an error, or no link reached is a different
    // story from "followed the skip link and read nothing". `navigated` is not read (#250: a tautology).
    if (!route || route.error || route.control === null) return null;
    if (!/\b(skip|jump)\b/i.test(String(route.control ?? ""))) return null;
    // A STRING IS A READING, the empty one included: the probe records "" when focus went somewhere silent,
    // and that is an observation. Only a missing or null value means the read itself failed.
    if (typeof route.nextFocusAfter === "string") return null;
    return `the probe followed ${JSON.stringify(String(route.control))} and recorded no nextFocusAfter reading`;
  },
});

/**
 * @param {any} capture
 * @param {{ type?: string } | null | undefined} signal
 * @returns {string | null} the reason the evidence is unmeasured, or null
 */
export function unmeasuredEvidence(capture, signal) {
  const decide = /** @type {Record<string, (capture: any) => string | null>} */ (UNMEASURED_EVIDENCE)[
    String(signal?.type ?? "")];
  return decide ? decide(capture) : null;
}

/** The signal types read from the link press. */
const READ_FROM_THE_PRESS = new Set(["link-status-silent", "route-title-stale", "skip-link-inert"]);

/**
 * The verdict for a signal that fired on the bad capture and stayed quiet on the good one. `OK` only when the
 * quiet was measured: a good capture whose press was not is the same hole, reported in the same category.
 * @param {string} id
 * @param {any} good
 * @param {{ type?: string } | null | undefined} signal
 */
export function discriminatingVerdict(id, good, signal) {
  const unmeasured = READ_FROM_THE_PRESS.has(String(signal?.type ?? "")) ? unmeasuredPress(good) : null;
  return unmeasured ? { id, verdict: "NO CAPTURES", unmeasured, side: "good" } : { id, verdict: "OK" };
}
