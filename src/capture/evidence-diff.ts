// @ts-check
/**
 * Did a change to the capture pipeline alter the EVIDENCE, or only its timing?
 *
 * This exists to make capture optimisations affordable. The cache key includes `provisionRevision`
 * and `CAPTURE_PROTOCOL_VERSION`, and changing either invalidates all 2,122 captures — so any Edge or
 * NVDA speed-up "costs a full recapture" before you even know whether it changed what NVDA says. The
 * key is a conservative proxy: it asks whether anything that COULD change the evidence changed, never
 * whether the evidence actually did. Nothing in the tooling could answer the second question --
 * `bench-capture.ts` reports phrase counts, which `CLAUDE.md` explicitly warns are not enough
 * ("assert what was heard, not how much"), and `check-signals` needs the recapture to have happened.
 *
 * So this compares evidence field by field, on the same pages, and reports one of three verdicts.
 *
 * The comparison is deliberately asymmetric about what matters. Structure and interaction are the
 * fields signals read, so any difference there is a real change. The transcript is subject to NVDA's
 * run-to-run variance, so it is compared as a SET with the drift named rather than as an exact
 * sequence — a capture is allowed to hear the same things in a different order, but not to stop
 * hearing them.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { compareIdentity, documentIdentity } from "@a11ign/evidence/document-identity";
import type { Loose } from "./loose.ts";

/** Fields a dataset signal can read. A difference in any of these is a change in evidence. */
/**
 * `any` deliberately, and only here. This module's whole job is walking a parsed capture by field paths
 * held in data (`EVIDENCE_FIELDS` below), so a precise shape would have to be re-stated for every field
 * the table names -- a second spelling of the table, which is the duplication this repo pays most for.
 * The paths are the contract; the object is JSON.
 */
export type EvidenceCapture = Record<string, Loose>;

/**
 * A field is a PATH: `[group, name]` inside `structure`/`interaction`, or `[name]` for a channel at the capture's top
 * level (#977). `fieldValues` walks any depth, and a field is named by `path.join(".")`.
 * @type {string[][]}
 */
const TABLE: string[][] = [
  ["structure", "headings"], ["structure", "landmarks"], ["structure", "formFields"],
  ["structure", "tableCells"], ["structure", "links"], ["structure", "lists"],
  ["structure", "graphics"],
  ["interaction", "controls"], ["interaction", "stateChanges"], ["interaction", "formChanges"],
  ["interaction", "postSubmitFields"], ["interaction", "focusOrder"],
  // ADDED 2026-08-29, and both were being read by criteria while this gate ignored them.
  //
  // `routeChange` is the declared evidence channel for 2.4.1 AND 2.4.2 in `criterion-coverage.ts` and
  // `outcomes.ts` — the single-page-app transition that "a static analyser cannot reach at all, because
  // the markup is valid at every instant and the failure is the TRANSITION". `postSubmitNames` is named
  // in capture-core's own protocol note as something "criteria read". Neither was compared, so a change
  // that broke `probeNavigation` would have reported SAME and shipped without a recapture — from the one
  // gate whose entire job is deciding whether 2,122 cached captures may be kept.
  //
  // This is the `repeat-capture` defect at a second tool: "compared ten fields and not `formChanges` or
  // `postSubmitFields` — the two carrying interaction evidence. Ten fields watched, and the ones this
  // fault lives in were not among them." A remedy that reached one of several tools.
  ["interaction", "postSubmitNames"], ["interaction", "routeChange"],
  // ADDED 2026-09-01 with capture-protocol 11, and `evidence-fields.test.ts` is what required it: both
  // appeared on captures the moment the fleet ran the new code, and a field on disk that is neither
  // compared nor excluded is a hole this gate cannot see. `frames` is the iframe sweep; `dialogEscape`
  // is an object, so it goes through the same flattening as `routeChange`.
  ["structure", "frames"], ["interaction", "dialogEscape"],
  // ADDED 2026-09-05, the day `focusReveal` first reached the channel — and `evidence-fields.test.ts`
  // is what required it, within minutes, exactly as designed. The field had existed on the worker
  // since the probe was written; it was dropped at four hops before reaching `interaction`, so no
  // capture carried it and nothing here was missing. The moment the drop was fixed, a field existed
  // on disk that this gate neither compared nor excluded — which means a change altering 1.4.13's
  // evidence would have reported SAME and shipped without a recapture, from the one gate whose job
  // is deciding whether cached captures may be kept. An OBJECT, so it flattens like `routeChange`.
  ["interaction", "focusReveal"],
  // F55's focus-event log (2.4.7). The guard caught this within MINUTES of the field first reaching a
  // capture rather than after it had shipped -- the exact mechanism this list exists for, working as
  // designed: `evidence-fields.test.ts` flagged it the moment a real capture of
  // `focus-removed-on-receipt-coupon` landed in `runs/`, before the entry below existed. An OBJECT holding
  // `scriptRemovedFocus`, an ARRAY of findings, so it needs the same flattening as `routeChange` and
  // `focusReveal` -- counting it would repeat the `formChanges`/`stateChanges` defect this file's own
  // history is full of. LISTED HERE ONCE ONLY: this entry was duplicated below for a while, which
  // `evidence-fields.test.ts` could not see because it compares through a `Set` -- a duplicate collapses
  // before the comparison runs, so the guard built to watch this exact list was blind to a defect inside
  // it. That file now has a test dedicated to exactly this, so it cannot recur unnoticed.
  ["interaction", "focusEvents"],
  // Capture-protocol 13. Both are OBJECTS, so they go through the same flattening as `routeChange` and
  // `dialogEscape` — a list-of-objects read as a count is the defect this file was fixed for today.
  ["interaction", "arrowNavigation"], ["interaction", "typedFeedback"],
  // Capture-protocol 14, for 3.2.1 On Focus. An OBJECT like the four above, so the same flattening
  // applies — and it matters more here than for most, because the whole finding is a pair of strings
  // (`titleBefore`, `titleAfter`) whose EQUALITY is the verdict. Compared by count it would read SAME on
  // a change that inverted the criterion.
  //
  // `typedFeedback` gained `titleBefore`/`titleAfter` in the same protocol for 3.2.2 and is already
  // listed, so the flattening picks those up without a second entry.
  ["interaction", "focusContext"],
  // ADDED 2026-09-19 (#984): excluded since this table began, on the theory that it "flips with probe
  // order and even with transient network conditions rather than with the page" -- a reason written
  // before capture-protocol 16's `checked` discriminant existed. Measured stable instead: 0 flips in 81
  // adjacent/repeat comparisons across 90 captures on 13 pages (two arms plus the acceptance repeat
  // pair), 95% upper bound ~3.7-4.8%, `checked: true` on all 379 corpus records that carry it. Mutation:
  // dropping this entry must make a pair differing only in `navigatedOnSubmit` read SAME.
  ["interaction", "navigatedOnSubmit"],
  // THE TOP-LEVEL DOM-ONLY CHANNELS -- #977. `media` (1.4.2's rule) and `formInputs` (1.3.5's rule and
  // `inputPurposeInvalid`, #170) sit BESIDE `structure`/`interaction`, not inside them, so a table of
  // `[group, name]` pairs could not name them and this gate read SAME for any change to either -- a
  // capture-pipeline change that broke `mediaCensus` or `formInputCensus` would have shipped without a
  // recapture. Arrays of objects, so `flatten` compares each entry's content, not the count. The class is
  // pinned in `evidence-fields.test.ts`, from capture-core's own typedefs, so the next top-level channel
  // cannot arrive unclassified.
  ["media"], ["formInputs"],
];

/**
 * WHETHER EACH SWEEP WAS ASKED -- `observed.<channel>.asked`, for the STRUCTURE channels (#985, product-manager's
 * ruling (b) on worker-judge's review). `asked` feeds `sweepCompleteness` (verify.ts: `asked: false` reads `unknown`,
 * which decides whether an absence is a finding) and the scorer's observation features, so a flip on an EMPTY
 * channel moved findings and model input while every channel compared `[] = []` and read SAME.
 *
 * A sweep's `asked` is fixed by the capture options -- deterministic for a page -- which is why STRUCTURE could be
 * derived straight from the table (`TABLE.filter(([group]) => group === "structure")`, a sweep added there is asked
 * about here without a second list). An INTERACTION channel's `asked` follows whether a control was ACTIVATED,
 * which varies with probe budgets, so it stayed out of `EVIDENCE_FIELDS` pending #984's flip-rate measurement --
 * and that measurement does NOT cover every interaction entry in the table, only the eight channels
 * `recordWhatWasAsked` (`capture-pure.mjs`) actually reports `asked` for (`controls`, `stateChanges`,
 * `postSubmitNames`, `focusReveal` and `focusEvents` have no `observed.<channel>` entry at all, so there is
 * nothing to compare or exclude). Named explicitly rather than filtered from `TABLE`, unlike structure, because
 * "every interaction entry" would be the wrong population.
 */
const INTERACTION_CHANNELS_ASKED_IS_MEASURED = Object.freeze([
  "formChanges", "postSubmitFields", "focusOrder", "dialogEscape", "arrowNavigation", "typedFeedback",
  "focusContext", "routeChange",
]);

const ASKED_OF_EACH_SWEEP = [
  ...TABLE.filter(([group]) => group === "structure").map(([, name]) => ["observed", name, "asked"]),
  // ADDED 2026-09-19 (#984): measured 0 flips in 98 adjacent pairs (all eight channels) plus 138 on the
  // acceptance repeat pair. Mutation: dropping one of these entries must make a pair differing only in
  // that channel's `observed.<channel>.asked` read SAME.
  ...INTERACTION_CHANNELS_ASKED_IS_MEASURED.map((name) => ["observed", name, "asked"]),
];

/** @type {string[][]} */
export const EVIDENCE_FIELDS: string[][] = [...TABLE, ...ASKED_OF_EACH_SWEEP];

/**
 * The key a field goes by in `gate:stability`'s `comparable()` and anywhere else a field needs one name: the bare
 * name for `[group, name]` (as it always was), the whole path otherwise -- so eight `observed.<channel>.asked`
 * entries cannot collide on `asked`, and a future `[structure, media]` cannot overwrite `[media]` in silence.
 * `top-level-channels.test.ts` holds every key distinct.
 * @param {readonly string[]} field @returns {string}
 */
export function fieldKey(field: readonly string[]): string {
  return field.length === 2 ? field[1] : field.join(".");
}

/**
 * WHAT IS DELIBERATELY NOT COMPARED, each with the reason -- beside the table it completes (#977). A capture
 * field is compared (`EVIDENCE_FIELDS`), a group whose fields are classified one level down, the transcript
 * (compared by `compareCapture` itself), or named here. `top-level-channels.test.ts` holds every field
 * capture-core's typedefs declare to exactly that; `evidence-fields.test.ts` holds every field on disk to it.
 * Moved here from `evidence-fields.test.ts`, which kept `navigatedOnSubmit`'s reason alone, so both guards read
 * one list.
 * @type {Readonly<Record<string, string>>}
 */
export const NOT_COMPARED: Readonly<Record<string, string>> = Object.freeze({
  // `interaction.navigatedOnSubmit` moved OUT of this list 2026-09-19 (#984): measured stable, 0 flips
  // in 81 comparisons -- see its entry in `TABLE` above.
  "interaction.leftSite": "where an activation took the browser off the page's site (#1363): a record of what "
    + "the PROBE did, like `navigatedOnSubmit` before it moved into the compared set (#984), and the capture "
    + "ENDS there -- so a capture that left and one that did not already differ in every channel the excursion "
    + "stopped, which is where evidence:check sees it",
  url: "which page was asked for; the pair is matched on it, and `documentIdentity` compares what was SERVED",
  screenReader: "which screen reader; `isUsableCapture` refuses anything but NVDA, so a difference is not a capture",
  capturedAt: "when; it differs on every capture of every page",
  diagnostics: "the capture's own debugging log, a FORBIDDEN_INPUT_KEY; marks and timings vary run to run",
  // NOT "compared in the channels it describes" -- that was false for `asked` (worker-judge's review of #985).
  observed: "COMPARED IN PART, so named here for the rest, part by part. `asked` for the STRUCTURE channels, and "
    + "for the eight INTERACTION channels `recordWhatWasAsked` reports it for (`formChanges`, `postSubmitFields`, "
    + "`focusOrder`, `dialogEscape`, `arrowNavigation`, `typedFeedback`, `focusContext`, `routeChange`), IS "
    + "compared (`observed.<channel>.asked`, EVIDENCE_FIELDS) -- the interaction half measured stable by #984 "
    + "(0 flips in 98+138 comparisons) 2026-09-19, after having stayed out because it follows whether a control "
    + "was ACTIVATED and so varies with probe budgets. NOT compared: `stop`, `why`, `activated` and `complete`, "
    + "which vary with NVDA's timing. product-manager's ruling (b) on #985",
  // THE ENVELOPE: added around the worker's own capture, so capture-core's typedefs do not declare them.
  task: "the request's task text, added by server.mjs; it is what was asked for, not what NVDA said",
  environment: "which browser, screen reader and worker took it, added by server.mjs; the capture cache keys on "
    + "it (`environmentKey`), and a difference is a different environment, not different evidence",
  meta: "backend metadata in the published CaptureResult (tool versions, timings), never evidence",
  provenance: "the cache's own stamp (`stampProvenance`: cacheKey, pageHash, options), bookkeeping about the capture",
});

/**
 * The fields `NOT_COMPARED` names that capture-core's typedefs do NOT declare, because something wraps the
 * worker's capture and adds them: server.mjs (`task`, `environment`), the published type (`meta`) and the cache
 * (`provenance`). Named so the class pin can tell an envelope field from an exclusion that outlived its field.
 */
export const ENVELOPE_FIELDS = Object.freeze(["task", "environment", "meta", "provenance"]);

/**
 * The two groups whose fields are classified one level down, and the one field compared outside the table --
 * `compareCapture` compares `transcript` itself, as a set with drift named. Exported so the two guards that
 * classify every capture field read one spelling.
 */
export const FIELD_GROUPS = Object.freeze(["structure", "interaction"]);
export const COMPARED_OUTSIDE_THE_TABLE = Object.freeze(["transcript"]);

/**
 * A phrase's shape, ignoring the wording NVDA varies between runs.
 *
 * Kept crude on purpose: lowercased and whitespace-collapsed only. Normalising harder (stripping
 * punctuation, numbers, role words) would hide exactly the differences this tool exists to find.
 */
/** @param {unknown} phrase */
function normalise(phrase: unknown) {
  return String(phrase ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * The comma-delimited "visited" state token inside a `control` string, and only that token — never a
 * name that happens to contain the word. #1106: browsing history reaches the evidence.
 *
 * `control` holds NVDA's whole announcement for a link or control — role, states and name together, as
 * one string ("navigation landmark, list, with 2 items, Permits, visited, same page, link") — so unlike
 * `baselineWaitedMs`/`atMs` below, which are OBJECT KEYS this gate can drop outright, `visited` is a STATE
 * WORD embedded inside a value this gate must keep comparing. Measured on the acceptance repeat pair,
 * `5109abd7`, protocol 17, 2 of 138 records (`acceptance-route-changes-title-does-not`, both variants):
 * the same case read "... Permits, visited, same page, link" in one repeat and "... Permits, same page,
 * link" in the other, nothing about the page or the code changed between them, and the difference sat
 * inside BOTH `interaction.formChanges[].control` and `interaction.routeChange.control` at once.
 *
 * Visited-link state is not a property of the page under test — `browser-profile.mjs` keeps ONE Edge
 * profile alive across every capture a worker guest takes (`readOrStampProfileIdentity`, #561), so
 * whether a link reads "visited" depends on which OTHER pages that worker happened to capture earlier,
 * not on the page or the capture code. The same shape as `baselineWaitedMs` below: a fact about THIS
 * RUN's history, not about the page's accessibility.
 *
 * EXACT SEGMENT MATCH ONLY, so a control whose NAME contains the word ("Recently visited pages, link") is
 * untouched — only a bare `visited` segment, delimited by `, ` on both sides (or the start/end of the
 * string), is state.
 *
 * NOT a change to `normalise` above: `normalise` also runs over the transcript, where `visited` is real,
 * page-relevant evidence for a real page (`capture-probes.mjs`'s own "View cookies, visited, link"
 * example, testing 2.4.2). This strip applies only where `flatten`/`fieldValues` read a `control` key, so
 * the transcript and every other channel keep comparing `visited` exactly as before.
 *
 * @param {string} normalisedControl already run through `normalise`
 */
function stripVisitedState(normalisedControl: string) {
  return normalisedControl.split(", ").filter((segment) => segment !== "visited").join(", ");
}

/**
 * The same browsing-history leak as `control`'s, one hop over (#1726, found running #1106's own fleet
 * confirmation). `probeRouteChange` (`capture-probes.mjs`) sets `announced: activation?.after ?? ""` and
 * ALSO records that same activation in the matching `interaction.formChanges[]` entry it writes
 * (`kind: "route"`) -- so when a route change produces no heading, the whole activation-delta announcement
 * is nothing but the just-activated link's own visited state, and that one value leaks into both
 * `routeChange.announced` and `formChanges[].after` at once, exactly as `control` leaked into two fields
 * for #1106. `capture-probes.mjs`'s own comment names it: "the failing page announced 'visited', NVDA
 * reporting the link's own state" -- a fact about the guest's browsing history, not the page.
 *
 * WHOLE-VALUE MATCH ONLY, unlike `stripVisitedState`'s comma-segment match: `announced`/`after` hold one
 * free-text announcement, not `control`'s comma-delimited role/state list, so a real announcement that
 * happens to CONTAIN "visited" as page content ("Recently visited pages, link") is real evidence and must
 * still compare -- only the fallback case, where "visited" is the ENTIRE remaining value, is noise.
 *
 * SCOPED TO THE `formChanges` ENTRY `probeRouteChange` ITSELF WROTE (`kind: "route"`), not `after` in
 * general: an unrelated form-submit or toggle probe whose `after` happened to read exactly "visited" is
 * real page evidence (a "Mark as visited" confirmation, say), not this leak, and must not be normalised
 * away just because it shares a key name with the field this leak actually reaches.
 *
 * @param {string} fieldPath @param {string} key @param {Record<string, unknown> | null | undefined} record
 *   the object `key` was read from -- `routeChange` itself, or the `formChanges[]` entry -- so the
 *   `kind` check can be made without a second walk of the capture
 * @param {string} normalisedValue already run through `normalise`
 */
function isRouteAnnouncementLeak(fieldPath: string, key: string, record: Record<string, unknown> | null | undefined, normalisedValue: string) {
  if (normalisedValue !== "visited") return false;
  if (fieldPath === "interaction.routeChange" && key === "announced") return true;
  return fieldPath === "interaction.formChanges" && key === "after" && record?.kind === "route";
}

/** The `routeChange` fields where `null` means the reading was not taken, and `""` that nothing was said (A11-1105). */
const NULL_IS_NOT_MEASURED = new Set(["announced", "nextFocusAfter"]);

/** In capitals because `normalise` lowercases, so nothing NVDA said can compare equal to it. */
const NOT_MEASURED = "NOT MEASURED";

/**
 * A field's comparable value, keyed so the two fields this gate must not compare literally — `control`
 * and the route-announcement leak above — can be adjusted without a second copy of the `normalise` call
 * at each of `flatten`'s and `fieldValues`' two call sites.
 *
 * @param {string} key @param {unknown} value @param {string} fieldPath
 * @param {Record<string, unknown> | null | undefined} record the object `key` was read from
 * @returns {string}
 */
function normaliseValue(key: string, value: unknown, fieldPath: string, record: Record<string, unknown> | null | undefined): string {
  if (value === null && fieldPath === "interaction.routeChange" && NULL_IS_NOT_MEASURED.has(key)) {
    return NOT_MEASURED;
  }
  const normalised = normalise(value);
  if (key === "control") return stripVisitedState(normalised);
  if (isRouteAnnouncementLeak(fieldPath, key, record, normalised)) return "";
  return normalised;
}

/**
 * Keys that are MEASUREMENTS OF THIS RUN rather than evidence about the page.
 *
 * `baselineWaitedMs` is how long `activateAndCaptureDelta` waited for speech to go quiet before pressing.
 * It is a wall-clock number and it differs on every capture of every page — so including it made a
 * `formChanges` entry compare unequal to itself, and this gate reported CHANGED on every form-probe case
 * whatever the code did.
 *
 * MEASURED 2026-09-06, on the run that was supposed to decide whether three probe fixes moved the
 * evidence: `48 compared: 42 same, 0 drift, 6 changed`, and all six were form cases whose ONLY differing
 * key was this one -- 300->320, 324->308, 316->300, 324->311, 323->300, 313->300. The verdict was CHANGED
 * and the evidence was identical.
 *
 * THE OVER-CORRECTION OF A REAL FIX, and worth naming as such. `flatten` exists because this gate used to
 * compare object lists BY COUNT and reported SAME when an error message vanished. That fix was right and
 * went one key too far: it swapped a false SAME (cheap, dangerous -- ship on stale evidence) for a false
 * CHANGED (safe, expensive -- ~4 h of fleet time, and a gate people stop believing). "Compare everything"
 * is not the opposite of "compare nothing"; comparing what is EVIDENCE is.
 *
 * DENY-LIST, NOT AN ALLOW-LIST, deliberately: a new field on a capture must default to being COMPARED, or
 * this gate goes quietly blind to it -- which is the original defect. Every exclusion is a timing or
 * bookkeeping value with a stated reason, and `evidence-fields.test.ts` requires that.
 *
 * EXPORTED as of the `repeat-capture.mjs` unification (2026-09-06): `gate:stability` and `evidence:check`
 * ask the same question of the same captures and had drifted onto TWO comparison implementations, found
 * when `atMs` was fixed here and `gate:stability` failed identically two hours later -- it read
 * `focusEvents` through its own, unaware flatten. `repeat-capture.mjs` now imports `EVIDENCE_FIELDS` and
 * `fieldValues` directly rather than keeping a second copy of "what to exclude" or "how to flatten".
 */
export const NOT_EVIDENCE_KEYS = new Set([
  // How long we waited for quiet before acting. A property of this run, not of the page.
  "baselineWaitedMs",
  // WHEN a focus event fired, in milliseconds since capture start. Every entry of `focusEvents.log`
  // carries one (`type`, `id`, `name`, `atMs`), and it necessarily differs on every capture -- so the log
  // compared unequal to itself and `gate:stability` reported the field UNSTABLE on every canary that
  // produces it.
  //
  // MEASURED 2026-09-06, and the arithmetic is what makes it certain rather than likely: exactly TWO
  // canaries declare `probeFocus: true` (`image-missing-alt-behind-consent/good` and `nls.uk/join/`), and
  // exactly those two failed on `focusEvents`. **2 of 2.** Real nondeterminism would have to be uncannily
  // unlucky to hit both and nothing else; a wall-clock field hits every capture by construction.
  //
  // THE SAME DEFECT AS `baselineWaitedMs` ABOVE, FOUND TWO HOURS LATER IN A SIBLING. That one was fixed
  // here without asking what OTHER compared field carries a timestamp -- the fix reached the instance and
  // not the class, which is this repo's most expensive recurring shape and the one its own record names
  // most often. `focusEvents` was added to `EVIDENCE_FIELDS` on 2026-09-05, so the two arrived a day
  // apart and neither review connected them.
  //
  // NOT the same as dropping the field: `type`, `id`, `name` and ORDER are all still compared, so a
  // control that stopped receiving focus, or events arriving in a different sequence, still registers.
  // What is excluded is only WHEN, and the rule that reads this log -- `focusLossEvidence` -- computes
  // `heldMs` from DIFFERENCES between adjacent entries, never from an absolute value, so nothing a rule
  // decides on is being hidden.
  "atMs",
]);

/**
 * One list entry's comparable form — a string as itself, an OBJECT as its sorted `key=value` pairs.
 *
 * `String({...})` is `"[object Object]"`, so mapping `normalise` over a list of objects made every entry
 * identical and compared the list BY COUNT. Measured 2026-09-01 on the real function: a `formChanges`
 * entry whose `after` went from `"Error: name is required"` to `""` reported **SAME**.
 *
 * Exactly two compared fields hold objects — `interaction.formChanges` and `interaction.stateChanges` —
 * and they are the evidence for 3.3.1, 4.1.2 and 4.1.3, including the head that gained 7.4 points of
 * recall in v17 by reading `formChanges[].kind`. So the one gate that decides whether 2,122 cached
 * captures may be kept was blind to the content of the channel most likely to move.
 *
 * This is the SAME defect the object branch below was written to fix, one shape along: that branch was
 * added for `routeChange`, a bare object, and objects INSIDE an array went on reading as a count. Its own
 * comment names the principle — *"comparing nothing while appearing to compare something is worse than
 * the omission it fixes"* — and the fix reached one of the two places the shape occurs. This repo's most
 * expensive recurring pattern, in the tool that exists to catch it.
 *
 * Keys are SORTED so a field-order change in capture-core cannot read as an evidence change; `undefined`
 * is written as the literal `undefined` rather than dropped, because a field that stopped being recorded
 * IS an evidence change and dropping it would hide exactly that.
 *
 * @param {unknown} entry @param {string} fieldPath the path this entry's array lives at (#1726: needed
 *   so `normaliseValue` can tell a `formChanges[].after` leak from an unrelated field sharing the key name)
 * @returns {string}
 */
function flatten(entry: unknown, fieldPath: string): string {
  if (!entry || typeof entry !== "object") return normalise(entry);
  return Object.entries(entry)
    .filter(([key]) => !NOT_EVIDENCE_KEYS.has(key))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${normaliseValue(key, value, fieldPath,
      (entry as Record<string, unknown>))}`)
    .join(" ");
}

/**
 * EXPORTED as of the `repeat-capture.mjs` unification: this is the ONE place a capture is reduced to
 * comparable strings for a field, so `gate:stability`'s N-way stability check and `evidence:check`'s
 * pairwise verdict read a field identically -- see `NOT_EVIDENCE_KEYS`'s comment for the incident that
 * forced this.
 *
 * @param {EvidenceCapture | null | undefined} capture
 * @param {string[]} field a path -- `[group, name]`, or `[name]` for a top-level channel (#977)
 * @returns {string[]}
 */
export function fieldValues(capture: EvidenceCapture | null | undefined, field: string[]): string[] {
  const value = field.reduce((at: Loose, key) => at?.[key], capture);
  const fieldPath = field.join(".");
  if (Array.isArray(value)) return value.map((entry) => flatten(entry, fieldPath));
  // AN OBJECT, FLATTENED. `routeChange` is `{control, titleBefore, titleAfter, headingBefore,
  // headingAfter}` rather than a list, and the array-only version returned [] for it — so adding it to
  // the table above without this would have compared nothing while appearing to compare something,
  // which is worse than the omission it fixes. Each entry becomes `key=value`, so a title that stopped
  // changing shows as a lost `titleafter=...` rather than a bare count.
  //
  // A VALUE THAT IS ITSELF AN ARRAY OF OBJECTS is flattened per element, not stringified whole — found
  // adding `focusEvents` (`{asked, checked, events, truncated, log}`, where `log` is the raw
  // `focusin`/`focusout` event array a rule reads directly since 2026-09-06 -- was
  // `scriptRemovedFocus`, a capture-computed verdict, before ADR 0021's "captures record, rules decide"
  // moved the analysis to `addFocusEventFindings`), the first object-shaped field to hold one. Without
  // this, `normalise` would `String()` the array, and `String({...})` is `"[object Object]"` -- the EXACT `formChanges`/
  // `stateChanges` defect this file's own history is about, arriving through the OTHER shape it can take:
  // that fix flattened an array of objects at the TOP level; this is an array of objects NESTED inside
  // an object field, which the object branch never learned.
  if (value && typeof value === "object") {
    return Object.entries(value).map(([key, entry]) =>
      `${key}=${Array.isArray(entry)
        ? entry.map((e) => flatten(e, fieldPath)).join(";")
        : normaliseValue(key, entry, fieldPath, value)}`);
  }
  // A SCALAR AT THE END OF A PATH is one value -- `observed.<channel>.asked` (#985) is a boolean, and returning
  // [] for it would compare nothing while appearing to compare something. `null` and absence stay [], exactly
  // as before, so no existing field changes how it reads.
  if (typeof value === "boolean" || typeof value === "number" || typeof value === "string") return [normalise(value)];
  return [];
}

/**
 * Items in `a` that are absent from `b`, preserving order and duplicates.
 * @param {string[]} a @param {string[]} b @returns {string[]}
 */
function missingFrom(a: string[], b: string[]): string[] {
  const remaining = [...b];
  return a.filter((item) => {
    const at = remaining.indexOf(item);
    if (at === -1) return true;
    remaining.splice(at, 1);
    return false;
  });
}

/**
 * Compare one capture against its baseline.
 *
 * Verdicts, worst first:
 *   DIFFERENT_DOCUMENT — the two captures were served different documents, so no field-level
 *                        comparison between them means anything. #687.
 *   CHANGED    — a field a signal reads differs. The cache MUST be invalidated for this change.
 *   DRIFT      — structure and interaction match; the transcript gained or lost phrases.
 *   SAME       — every field matches and the transcript carries the same phrases.
 *
 * DIFFERENT_DOCUMENT SHORT-CIRCUITS, and returns no `changes` and no `phrases`. Two captures of one URL
 * that were served different documents differ in nearly every field, and every one of those differences
 * is TRUE and IRRELEVANT — it is the list that sends a reader after the capture path when the cause was
 * the page. Measured on `https://calendly.com/` eight minutes apart on one worker: one capture was served
 * `accounts.google.com`'s sign-in wall (the form probe activated "Continue with Google"), the other
 * `calendly.com/scheduling`. Both records say `url: "https://calendly.com/"`.
 *
 * The identity check can only ever ADD a refusal. When the marks it reads are absent — a corpus capture
 * carries no `targetUrl` and no `titleSource` — `compareIdentity` returns UNCOMPARABLE and this falls
 * through to exactly the comparison it always did. `identity` is attached to every result either way, so
 * a caller can always say which document it is talking about.
 *
 * DRIFT is the interesting one: it is what NVDA's normal variance looks like, but it is also what
 * evidence rot looks like, so the phrases are named rather than counted. A readiness gate once
 * replaced the first line of every capture and phrase COUNTS did not move — that is precisely the
 * failure a count-based check cannot see.
 */
/**
 * Both are required to be REAL captures: every caller guards first, and the body dereferences
 * `transcript` unguarded, which has been its contract since it was written.
 *
 * @param {EvidenceCapture} baseline
 * @param {EvidenceCapture} candidate
 */
export function compareCapture(baseline: EvidenceCapture, candidate: EvidenceCapture) {
  const identity = compareIdentity(documentIdentity(baseline), documentIdentity(candidate));
  if (identity.verdict === "DIFFERENT_DOCUMENT") {
    // `phrases: null` rather than zeroed counts. A transcript comparison that did not happen must not
    // render as "nothing drifted" -- the absence of a measurement is not the measurement zero (#677).
    return { verdict: "DIFFERENT_DOCUMENT", identity, changes: [], phrases: null };
  }
  const changes = [];
  for (const field of EVIDENCE_FIELDS) {
    const before = fieldValues(baseline, field);
    const after = fieldValues(candidate, field);
    const lost = missingFrom(before, after);
    const gained = missingFrom(after, before);
    if (lost.length || gained.length) {
      changes.push({ field: field.join("."), before: before.length, after: after.length, lost, gained });
    }
  }

  const before = (baseline.transcript ?? []).map(normalise);
  const after = (candidate.transcript ?? []).map(normalise);
  const lostPhrases = missingFrom(before, after);
  const gainedPhrases = missingFrom(after, before);

  const verdict = changes.length ? "CHANGED"
    : (lostPhrases.length || gainedPhrases.length) ? "DRIFT"
      : "SAME";
  return {
    verdict, changes, identity,
    phrases: { before: before.length, after: after.length, lost: lostPhrases, gained: gainedPhrases },
  };
}

/**
 * Roll individual comparisons up into a decision about the cache.
 *
 * The rule is the point of the whole tool: **only a CHANGED verdict justifies invalidating the
 * cache.** DRIFT alone does not — NVDA varies between runs, and a recapture would produce drift
 * against itself — but drift on most of the sample is a signal worth a human look, so it is reported
 * with its scale rather than waved through.
 */
/**
 * @param {{ comparison?: { verdict?: string } | null }[]} results
 */
export function summarise(results: { comparison?: { verdict?: string; } | null; }[]) {
  // SKIPPED is a verdict about the CHECK, not the evidence: the page title could not be read, so the
  // capture could not be gated and must not be compared. It was added when a down page server made
  // every title read fail, the gate was bypassed, and 48 captures of Edge's error page were reported
  // as changed evidence -- a recommendation to recapture 2,122 captures.
  // `Record<string, number>` rather than the inferred five-key object. The guard below is precisely a
  // check for a verdict NOT among those five, so a type that admits only the five makes the recovery
  // path unexpressible -- the shape of "a check must never reject evidence whose absence is the finding",
  // applied to a lookup.
  /** @type {Record<string, number>} */
  const counts: Record<string, number> = { SAME: 0, DRIFT: 0, CHANGED: 0, REJECTED: 0, SKIPPED: 0, DIFFERENT_DOCUMENT: 0 };
  // Count defensively. An unknown verdict used to land as `undefined + 1` -> NaN, which propagates
  // through `compared`, the drift share and the recommendation, so a new verdict silently turned the
  // whole summary into nonsense rather than failing.
  for (const { comparison } of results) {
    const verdict = comparison?.verdict;
    // `typeof !== "string"` FIRST, and it is not ceremony: a missing verdict is precisely the unknown
    // verdict this guard exists for, and folding it in is what lets the compiler agree the line below
    // is safe. The runtime answer is unchanged -- `hasOwn(counts, undefined)` was already false.
    if (typeof verdict !== "string" || !Object.hasOwn(counts, verdict)) {
      throw new Error(`unknown evidence verdict ${JSON.stringify(verdict)}`);
    }
    counts[verdict] += 1;
  }
  // REJECTED captures are excluded from the denominator, not counted against the change. A capture the
  // pipeline itself would throw away says nothing about whether the evidence moved -- it says the
  // capture failed, which a real run answers by retrying. Including them would let a flaky worker
  // masquerade as an evidence change, and that is how a good optimisation gets blamed for a bad guest.
  // DIFFERENT_DOCUMENT IS EXCLUDED FROM THE DENOMINATOR, like REJECTED and SKIPPED and for the same
  // reason: a capture of a DIFFERENT PAGE says nothing about whether the evidence moved. It is counted
  // into `attempted` below, so it makes the run inconclusive rather than shrinking the sample silently.
  const compared = counts.SAME + counts.DRIFT + counts.CHANGED;
  const driftShare = counts.DRIFT / (compared || 1);
  const rejectedNote = (counts.REJECTED
    ? ` ${counts.REJECTED} capture(s) were rejected by the pipeline's own gates and excluded; re-run if that is most of the sample.`
    : "")
    // Never silent. A check that quietly examined less than it was asked to is how "unchanged" comes
    // to mean "unexamined", which is the failure this whole verdict exists to prevent.
    + (counts.SKIPPED
      ? ` ${counts.SKIPPED} capture(s) could not be gated (page title unreadable) and were NOT compared.`
      : "")
    + (counts.DIFFERENT_DOCUMENT
      ? ` ${counts.DIFFERENT_DOCUMENT} capture(s) were served a DIFFERENT DOCUMENT from their baseline `
        + "and were NOT compared -- see each one's `identity.differing` for the two documents. That is a "
        + "fact about the page, not about the capture pipeline."
      : "");
  // Zero comparisons is NOT "unchanged". `evidenceChanged: counts.CHANGED > 0` is false when
  // nothing was compared at all, so a run in which every capture failed reported "evidence
  // unchanged — safe to ship" and exited 0. Observed: 48 of 48 captures failed with
  // EHOSTUNREACH because the worker had gone to sleep, and this said the evidence was fine.
  //
  // The note above already says a check that examined less than it was asked to must never be
  // silent — it just did not cover examining NOTHING, which is the extreme case rather than a
  // different one.
  const examinedNothing = compared === 0;
  // PARTIAL COVERAGE IS NOT A PASS EITHER, and the comment above stopped one step short of saying so:
  // it fixed the extreme (nothing compared) and left the middle open. Measured 2026-08-21 -- a concurrent
  // run stopped the page server 2 captures in, and this reported
  //
  //     2 compared: 2 same, 0 drift, 0 changed
  //     evidence unchanged -- safe to ship WITHOUT invalidating the cache
  //
  // on 2 of 48, exiting 0. The skip note was printed and true, and the verdict above it still said ship.
  //
  // The sample is STRATIFIED one case per family precisely so no family goes unexamined, so a skipped
  // capture is not a smaller sample -- it is a family about which this tool now has no opinion, while
  // answering a question ("may I keep 2,122 cached captures?") whose wrong answer is expensive. Full
  // coverage or no verdict; a re-run costs minutes.
  const attempted = compared + counts.SKIPPED + counts.REJECTED + counts.DIFFERENT_DOCUMENT;
  const coverage = attempted ? compared / attempted : 0;
  const inconclusive = compared === 0 || compared < attempted;
  return {
    counts, compared, attempted, coverage, inconclusive, examinedNothing,
    evidenceChanged: counts.CHANGED > 0,
    // Named threshold rather than a bare number: below this, drift is NVDA being NVDA.
    driftIsWidespread: driftShare > WIDESPREAD_DRIFT_SHARE,
    // DIFFERENT_DOCUMENT LEADS, ahead of `examinedNothing`. When every capture was served another page
    // `compared` is 0 and the extreme branch would say "every capture failed or was excluded" -- which is
    // a true sentence about the wrong thing, and points at the worker rather than at the page.
    differentDocument: counts.DIFFERENT_DOCUMENT > 0,
    recommendation: recommendationFor({ counts, compared, attempted, examinedNothing, inconclusive,
      driftShare }) + rejectedNote,
  };
}

/**
 * The sentence a reader acts on. Split out of `summarise` so that function stays inside the complexity
 * gate -- the honest fix for a long branch, rather than a suppression.
 *
 * ORDER IS THE POINT, and it is the whole reason this is one expression rather than five ifs:
 * DIFFERENT_DOCUMENT leads, because when every capture was served another page `compared` is 0 and
 * `examinedNothing` would say "every capture failed or was excluded. Check the worker is reachable" --
 * a true sentence pointing at the wrong thing.
 *
 * @param {{ counts: Record<string, number>, compared: number, attempted: number,
 *           examinedNothing: boolean, inconclusive: boolean, driftShare: number }} state
 * @returns {string}
 */
function recommendationFor({ counts, compared, attempted, examinedNothing, inconclusive, driftShare }: {
        counts: Record<string, number>; compared: number; attempted: number;
        examinedNothing: boolean; inconclusive: boolean; driftShare: number;
    }): string {
  return (counts.DIFFERENT_DOCUMENT
      ? `DIFFERENT DOCUMENT — ${counts.DIFFERENT_DOCUMENT} of ${attempted} capture(s) were served a `
        + "page other than their baseline's, so this cannot say whether the evidence moved and MUST NOT "
        + "be read as though it could. Settle which document you meant to capture first."
      : examinedNothing
      ? "NOTHING WAS COMPARED — this is not a pass. Every capture failed or was excluded, so the "
        + "evidence is UNKNOWN. Check the worker is reachable and the dataset pages are being served."
      : inconclusive
        ? `INCONCLUSIVE — only ${compared} of ${attempted} captures could be compared, so whole families `
          + "went unexamined and this cannot say whether the evidence moved. Fix the cause below and re-run; "
          + "do NOT read the comparisons that did land as a verdict on the ones that did not."
      : counts.CHANGED > 0
        ? "evidence CHANGED — triage each one: a field a signal reads may have moved. If real, bump CAPTURE_PROTOCOL_VERSION and recapture."
        : driftShare > WIDESPREAD_DRIFT_SHARE
          ? "no field changed, but most of the sample drifted — re-run to separate NVDA variance from a real effect before trusting this."
          : "evidence unchanged — safe to ship WITHOUT invalidating the cache.");
}

/** Above this share of drifting captures, stop calling it NVDA variance and look again. */
const WIDESPREAD_DRIFT_SHARE = 0.5;

/**
 * The capture filename shape — `<id>.<variant>.json` — spelled out at seven call sites before this one
 * became the shared one (three of them built the string with `+` rather than a template literal, which
 * is why a plain substring search for the pattern missed them). Anything that reads or writes a dataset
 * capture by id and variant should go through this rather than re-spelling the shape.
 *
 * @param {string} dir @param {string} id @param {string} variant
 * @returns {string}
 */
export function captureFilePath(dir: string, id: string, variant: string): string {
  return resolve(dir, `${id}.${variant}.json`);
}

/**
 * The sibling shape for a REJECTED capture attempt, which carries the attempt number too
 * (`capture-screenreader-dataset.mjs` writes these when a captured pair fails validation and is kept
 * for diagnosis rather than overwriting the last good one).
 *
 * @param {string} dir @param {string} id @param {string} variant @param {number} attempt
 * @returns {string}
 */
export function rejectedCaptureFilePath(dir: string, id: string, variant: string, attempt: number): string {
  return resolve(dir, `${id}.${variant}.attempt${attempt}.json`);
}

/**
 * Read a capture, or null when the baseline has no such case.
 *
 * ABSENT and UNREADABLE are different findings and must stay that way — audit §9. A file that does not
 * exist means "not captured yet", a normal state for an in-progress corpus; a file that exists and will
 * not parse means the write was interrupted or the disk lied, which is a data-integrity problem no
 * consumer should silently read as "nothing to report". So: missing -> null, malformed -> throw, naming
 * the path and the cause. Four copies of this function existed with three different answers to that
 * question before this one became the shared one — one swallowed BOTH cases to null (so a torn write
 * and an uncaptured case were the same "no evidence" to every caller downstream), and two had no
 * try/catch at all (so a malformed file crashed the whole run with a bare `SyntaxError` naming no path).
 *
 * @param {string} dir @param {string} id @param {string} variant
 */
export function readCapture(dir: string, id: string, variant: string) {
  const path = captureFilePath(dir, id, variant);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`could not read ${path}: ${(error as Error).message}`, { cause: error });
  }
}

/**
 * Does this capture carry real NVDA evidence — the one question every consumer of `readCapture` asks
 * next, answered once rather than up to three different ways.
 *
 * FOUND 2026-09-06 (audit §9): three copies existed, and one was weaker than the other two — it checked
 * for a non-empty transcript but never checked WHICH screen reader produced it, so a capture missing
 * `screenReader` entirely, or carrying a non-NVDA value, would read as usable to that ONE consumer
 * (`export-screenreader-dataset.mjs` — the training-set builder) while `capture-cache.mjs` and
 * `capture-resume.mjs` would both correctly refuse to trust it. Measured against the 2,178 real captures
 * on disk at the time: none currently exercise the gap (every one carries `screenReader: "NVDA"`, present
 * since this project's first commit) — but a predicate that can silently admit what its siblings reject
 * is exactly the shape CLAUDE.md warns about for evidence pipelines, whether or not today's corpus happens
 * to be clean.
 *
 * @param {Record<string, any> | null} capture
 */
export function isUsableCapture(capture: Record<string, Loose> | null) {
  return unusableReason(capture) === null;
}

/**
 * Why this capture is NOT usable, or `null` when it is. `isUsableCapture` is this being `null`, so a sweep
 * that refuses a capture can say WHY in the same words the predicate used (#2433).
 *
 * THE THIRD REFUSAL is a capture in which NVDA never read the page (#2412): its focus was on a `cmd.exe`
 * console, so the transcript is `["blank","blank"]` and `documentReady` titled "C: Windows SYSTEM 32 cmd dot
 * exe". The transcript is non-empty and the reader is NVDA, so the two older tests admitted it, and it was
 * scored as a calibration page that "read" nothing (0.7665 -> 0.5069 on a page that had not changed). It is
 * defined by WHAT THE CAPTURE SAYS -- every line is `blank`, or the last `documentReady` names the console --
 * and not by a length: no threshold is taken on trust, because the shortest LEGITIMATE transcript is not known.
 * The only corpus copies readable when this was written held two Southwark captures each (240 and 250 lines
 * admitted), which bounds nothing, so a "few lines" rule would be a number with no source.
 *
 * The LAST `documentReady` decides the title, because `capture-setup.mjs` marks one per attempt and a retry
 * that reached the browser after an attempt on a console is a capture that read the page.
 *
 * @param {Record<string, any> | null} capture
 * @returns {string | null}
 */
export function unusableReason(capture: Record<string, Loose> | null): string | null {
  if (capture?.screenReader !== "NVDA") return "not a capture NVDA made";
  if (!Array.isArray(capture.transcript) || capture.transcript.length === 0) return "empty transcript";
  if (capture.transcript.every((line: unknown) => typeof line === "string" && line.trim() === "blank")) {
    return `NVDA read only "blank" (${capture.transcript.length} line(s)), so it never read the page`;
  }
  const title = lastDocumentReadyTitle(capture.diagnostics);
  if (typeof title === "string" && CONSOLE_WINDOW_TITLE.test(title)) {
    return `NVDA's focus was on a console window, not the browser (documentReady title "${title}")`;
  }
  return null;
}

/** NVDA speaks `cmd.exe` as "cmd dot exe", so that is what a title names when focus sat on the console. */
const CONSOLE_WINDOW_TITLE = /\bcmd dot exe\b/i;

/** @param {unknown} diagnostics @returns {unknown} */
function lastDocumentReadyTitle(diagnostics: unknown): unknown {
  if (!Array.isArray(diagnostics)) return undefined;
  const marks = diagnostics.filter((event) => event?.event === "documentReady");
  return marks.at(-1)?.title;
}

/**
 * Split loaded capture entries (`{ capture }` wrappers, as the real-page corpus stores them) into those the
 * sweep may score and those it must refuse, each refused one with the reason.
 *
 * Pure, so a sweep's "N scored" can be pinned without a lab: the number it prints is `kept.length`, which
 * is the number it READ (#2433).
 *
 * @template {{ capture?: Record<string, any> | null }} E
 * @param {readonly E[]} entries
 * @returns {{ kept: E[], refused: { url: string, reason: string }[] }}
 */
export function refuseUnusableEntries<E extends { capture?: Record<string, Loose> | null }>(entries: readonly E[]): { kept: E[]; refused: { url: string; reason: string; }[]; } {
  /** @type {E[]} */ const kept: E[] = [];
  /** @type {{ url: string, reason: string }[]} */ const refused: { url: string; reason: string; }[] = [];
  for (const entry of entries) {
    const reason = unusableReason(entry.capture ?? null);
    if (reason === null) kept.push(entry);
    else refused.push({ url: String(entry.capture?.url ?? "(no url)"), reason });
  }
  return { kept, refused };
}

/**
 * The lines a sweep prints for what it refused. EMPTY when it refused nothing, so a clean sweep carries no
 * line to learn to skip.
 * @param {readonly { url: string, reason: string }[]} refused
 * @returns {string[]}
 */
export function refusalLines(refused: readonly { url: string; reason: string; }[]): string[] {
  if (!refused.length) return [];
  return [
    `  REFUSED ${refused.length} capture(s) NVDA did not read the page in; they are not in the scored total:`,
    ...refused.map((r) => `    ${r.url}  --  ${r.reason}`),
  ];
}
