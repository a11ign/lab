/**
 * The budget ladder, asserted rather than assumed.
 *
 * A capture nests inside three deadlines defined in three different files, and nobody had checked they were
 * ordered. The capture budget was 120 s inside a worker hard timeout of 240 s — so captures were cut off
 * less than half way to the limit their own worker tolerated, and the phases that run last lost their
 * evidence. That failure is silent: the capture still returns 200 with a transcript, just without the
 * interaction probes that carry 3.3.1 and 4.1.3.
 *
 * Measured on the W3C survey page, which is where the numbers come from:
 *
 *   read-through      61 s   (89 lines, completed naturally with stopReason `repeatBottom`)
 *   heading+landmark   8 s
 *   formField         43 s   (16 fields, activating controls)
 *   link/list/postSubmit  starved — each returned `deadline` having examined nothing
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  budgetLadderIsSound,
  CAPTURE_HARD_TIMEOUT_DEFAULT_MS,
  DEFAULT_BUDGET_MS,
  POST_READ_RESERVE_MS,
  readThroughDeadline,
  activationDeadline,
  WORST_CASE_STARTUP_MS,
} from "@a11ign/screenreader-worker/capture-pure";
import { CAPTURE_CLIENT_TIMEOUT_MS } from "@a11ign/screenreader-fleet/worker-http";
import { workerSource } from "../packaging/laid-worker.ts";
import { sourceFiles } from "../../../worker-fleet/src/source-walk.ts";

/**
 * The host's per-capture timeout, READ from the file that owns it rather than copied here.
 *
 * It is the FLEET JOB SERVICE'S timeout now (A11-263): a lab client submits cases and waits for the job, so no lab client holds a per-capture ceiling of its own, and the
 * service sends every capture through the shared client, whose default is `CAPTURE_CLIENT_TIMEOUT_MS`. A hardcoded copy would keep asserting the old number after somebody
 * lowered the real one, so the ladder would look sound while the outermost rung had moved underneath it -- the same silent-drift failure the ladder exists to prevent,
 * reintroduced by its own test. Static parse rather than an import, because that module is a script: `pure-graph.test.ts` sets the precedent for checking a source file by reading it.
 */
const HOST_TIMEOUT_MS = (() => {
  const here = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(here, "..", "..", "..", "worker-fleet", "src", "worker-http.ts"), "utf8");
  const match = src.match(/CAPTURE_CLIENT_TIMEOUT_MS\s*=\s*([\d_]+)/);
  if (!match) throw new Error("could not read the host capture timeout — has CAPTURE_CLIENT_TIMEOUT_MS been renamed?");
  return Number(match[1].replace(/_/g, ""));
})();

/**
 * How long desktop preparation may run BEFORE the hard-timeout-wrapped capture attempt even starts —
 * architecture-audit.md §14.5 item 2. Read from `server.mjs` for the same reason `HOST_TIMEOUT_MS` above
 * is read rather than copied: a hardcoded number here would keep asserting the old value once somebody
 * changed the real one, which is the exact silent-drift failure this whole file exists to prevent.
 */
const DESKTOP_PREPARE_MS = (() => {
  const src = readFileSync(workerSource("src/server.mjs"), "utf8");
  const match = src.match(/DESKTOP_PREPARE_TIMEOUT_MS\s*=\s*([\d_]+)/);
  if (!match) throw new Error("could not read DESKTOP_PREPARE_TIMEOUT_MS — has that constant been renamed?");
  return Number(match[1].replace(/_/g, ""));
})();

test("the ladder the shipped constants form is ordered", () => {
  // The whole point. If this fails, some edit has made a capture's own budget exceed what contains it,
  // and the symptom will be truncated evidence rather than an error.
  assert.ok(budgetLadderIsSound({
    budgetMs: DEFAULT_BUDGET_MS,
    hardTimeoutMs: CAPTURE_HARD_TIMEOUT_DEFAULT_MS,
    hostTimeoutMs: HOST_TIMEOUT_MS,
    startupMs: WORST_CASE_STARTUP_MS,
  }), `budget ${DEFAULT_BUDGET_MS} + startup ${WORST_CASE_STARTUP_MS} must fit inside `
    + `hard timeout ${CAPTURE_HARD_TIMEOUT_DEFAULT_MS}, which must fit inside host ${HOST_TIMEOUT_MS}`);
});

test("startup is counted against the hard timeout, because the budget excludes it", () => {
  // The subtlety that makes the arithmetic non-obvious: the capture deadline is taken AFTER NVDA is up, so
  // a cold start (measured at 44 s, once including an NVDA restart) is invisible to the budget and fully
  // visible to the hard timeout. Ignoring it is how a "safe" budget trips the timeout on a cold guest.
  assert.ok(DEFAULT_BUDGET_MS + WORST_CASE_STARTUP_MS < CAPTURE_HARD_TIMEOUT_DEFAULT_MS);
  // And the naive check that omits startup must not be what we rely on: prove it would pass a bad ladder.
  //
  // DERIVED from the shipped hard timeout rather than hardcoded. The previous version used a literal 270_000,
  // chosen to be unsafe against a 280_000 hard timeout — so raising the hard timeout for real pages made that
  // budget safe and this assertion failed for a reason that had nothing to do with the property under test. A
  // test whose fixture is pinned to a constant it does not own goes stale the moment the constant moves.
  const unsafeBudget = CAPTURE_HARD_TIMEOUT_DEFAULT_MS - Math.floor(WORST_CASE_STARTUP_MS / 5);
  assert.ok(unsafeBudget + WORST_CASE_STARTUP_MS > CAPTURE_HARD_TIMEOUT_DEFAULT_MS
    && unsafeBudget < CAPTURE_HARD_TIMEOUT_DEFAULT_MS,
    "the fixture must be a budget that fits WITHOUT startup and overflows WITH it, or it tests nothing");
  assert.ok(budgetLadderIsSound({
    budgetMs: unsafeBudget, hardTimeoutMs: CAPTURE_HARD_TIMEOUT_DEFAULT_MS, hostTimeoutMs: HOST_TIMEOUT_MS,
    startupMs: 0,
  }), "with startup ignored, an unsafe budget looks fine — which is why startupMs is a parameter");
  assert.equal(budgetLadderIsSound({
    budgetMs: unsafeBudget, hardTimeoutMs: CAPTURE_HARD_TIMEOUT_DEFAULT_MS, hostTimeoutMs: HOST_TIMEOUT_MS,
    startupMs: WORST_CASE_STARTUP_MS,
  }), false, "and why the real check refuses it");
});

test("an inverted ladder is REFUSED, so the guard is known to fire", () => {
  // The exact configuration that shipped: a budget larger than the hard timeout containing it.
  assert.equal(budgetLadderIsSound({
    budgetMs: 300_000, hardTimeoutMs: 240_000, hostTimeoutMs: 300_000, startupMs: 0,
  }), false);
  // A hard timeout the host gives up before is equally broken, from the other end.
  assert.equal(budgetLadderIsSound({
    budgetMs: 60_000, hardTimeoutMs: 400_000, hostTimeoutMs: 300_000, startupMs: 0,
  }), false);
  // And a reserve that does not fit inside the budget would starve the read-through completely.
  assert.equal(budgetLadderIsSound({
    budgetMs: 30_000, hardTimeoutMs: 240_000, hostTimeoutMs: 300_000, startupMs: 0,
  }), false, "the reserve must be smaller than the budget it is carved out of");
});

test("the read-through stops early, leaving the reserve for the phases after it", () => {
  const now = 1_000_000;
  const captureDeadline = now + DEFAULT_BUDGET_MS;
  assert.equal(captureDeadline - readThroughDeadline(captureDeadline, now), POST_READ_RESERVE_MS);
});

test("a small budget scales the reserve down instead of reading nothing", () => {
  // `capture-check` and the unit paths pass short budgets. Subtracting a fixed 60 s from a 10 s budget
  // would put the read deadline in the past, so the read-through would return an empty transcript — which
  // this pipeline reports as "the page announced nothing", the signature of a real failure.
  const now = 1_000_000;
  assert.equal(readThroughDeadline(now + 10_000, now) - now, 5_000, "half of what is left");
  assert.equal(readThroughDeadline(now + 2_000, now) - now, 1_000);
});

test("an already-expired budget is returned unchanged, not pushed further into the past", () => {
  const now = 1_000_000;
  assert.equal(readThroughDeadline(now - 5_000, now), now - 5_000);
  assert.equal(readThroughDeadline(now, now), now);
});

test("the reserve is big enough for the phases it protects", () => {
  // Measured: link 3.6 s + list 3.6 s + postSubmit 4.9 s on the page that starved, and the formField sweep
  // reached 43 s on the same page. The reserve cannot guarantee a huge formField sweep AND the tail, so it
  // is sized for the tail — the part nothing else can produce evidence for.
  const measuredTailMs = 3_600 + 3_600 + 4_900;
  assert.ok(POST_READ_RESERVE_MS > measuredTailMs * 4,
    "the reserve should carry the measured tail several times over, since pages vary");
});

/**
 * The ladder above is arithmetic over constants. This asserts the constants are the ones that actually
 * APPLY -- which they were not.
 *
 * Node's global `fetch` is undici, and undici stops waiting for response HEADERS after 300 s independently
 * of any `AbortSignal`. So while the capture clients used `fetch`, the real outermost rung was 300 s: it sat
 * BELOW the worker's own 520 s hard timeout, and every constant this file checks was decorative above it.
 * The ladder test passed throughout, because a rung it does not know about is a rung it cannot measure.
 *
 * Measured on Node v24.7.0 against a server that withheld headers for 310 s: global fetch threw
 * UND_ERR_HEADERS_TIMEOUT with a 560 s AbortSignal; the same request over `node:http` returned 200.
 *
 * The rule is not "never use fetch" -- `pageTitle` fetches a dataset page on a 15 s budget and is fine.
 * It is that a budget which can EXCEED undici's cap must not be expressed as an AbortSignal, because there
 * the number is simply ignored and the failure looks like a dead worker.
 *
 * Grepping the source is crude, but the alternative is a 300-second test.
 */
const UNDICI_HEADERS_CAP_MS = 300_000;

/**
 * Every capture client, DISCOVERED rather than listed.
 *
 * The previous version of this guard named three files. Seven others posted captures and it could not
 * see any of them -- including `occurrence-verdict-stability.ts`, which declared 560 s and got 300 s,
 * the exact defect this guard was written for. A hardcoded list is a guard that only checks the places
 * somebody already thought of, which is the same shape as the worker-file list that let a file deploy
 * invisibly.
 */
const LAB_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function captureClients(): Array<[string, string]> {
  // The WALK comes from `source-walk.mjs`; only the PREDICATE is this test's business. It was a private
  // copy here, and a second copy was about to be written for the `--worker` validation guard — two
  // discoveries of the same tree, which drift, which is the defect this test exists to catch one level up.
  // `dist` and `.test.` exclusions live in the shared walk with the reasons attached.
  // TWO ROOTS since the fleet went flat (a11ign/a11ign#4224): `sourceFiles()` walks the laid `screenreader-fleet`, which now holds `src/` alone (the shared client and
  // `compare-workers`), while the capture scripts and harnesses (`capture-real-pages`, `repeat-capture`, ...) are this repository's own and were found there before only because the
  // laid fleet carried the whole repository. Walking both keeps every client in the population, not the two the fleet still holds.
  return [...sourceFiles(), ...sourceFiles({ root: LAB_ROOT })]
    // The worker SERVES this route; it is not a client of it.
    .filter(([path]) => !path.endsWith("server.mjs"))
    // A CLIENT IS ONE THAT DECLARES A BUDGET, however it sends the request. This matched `method: "POST"`
    // literally, so when the nine hand-rolled POSTs moved behind `captureTolerantly` the walk found four
    // and the whole guard went quiet — which its own count assertion caught, exactly as designed. The
    // shared client is now one of the matches, and so is anything that passes a timeout to it.
    .filter(([, src]) => /\/capture\b/.test(src)
      && (/method:\s*["']POST["']/.test(src) || /\bcaptureTolerantly\(/.test(src)));
}

test("the shared capture client posts through requestJson — proved, not assumed", () => {
  // The delegation the assertion above depends on. `requestJson` uses node:http directly, so it has no
  // undici headers cap; a `fetch` here would silently reimpose a 300 s ceiling on every capture client at
  // once, and each one's own budget would read as though it applied.
  const here = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(
    join(here, "..", "..", "..", "worker-fleet", "src", "capture-client.ts"), "utf8");
  assert.match(src, /\brequestJson\(/, "captureTolerantly must send its POST through requestJson");
  assert.doesNotMatch(src, /\bfetch\(/,
    "a fetch here would put undici's 300 s headers cap back under every client that delegates to this one");
});

test("no capture client declares a budget that undici will silently ignore", () => {
  const clients = captureClients();

  // A discovery that finds nothing would pass every assertion below in perfect silence -- this repo's
  // own rule about checks that report success having examined nothing. A client that SENDS a capture is the shared one, the local VM route and the fleet's own comparison; every
  // other lab client submits a fleet job (A11-263) and is counted by the census of submitters below. Three send one today.
  assert.ok(clients.length >= 3,
    `only found ${clients.length} capture clients; the discovery walk is broken, not the codebase clean`);

  for (const [name, src] of clients) {
    // DIRECTLY OR THROUGH THE SHARED CLIENT. `captureTolerantly` posts via `requestJson` -- proved by the
    // next test rather than trusted here, because widening this on a comment's say-so would be the hole
    // the assertion exists to close. Nine clients moved behind it in one change; if it ever grew its own
    // `fetch`, every one of them would lose the ceiling and this list would still be waving them through.
    assert.match(src, /requestJson|captureTolerantly/,
      `${name} must post captures through requestJson (worker-http.mjs), which has no headers cap — `
      + "directly, or via captureTolerantly which does");

    for (const [, argument] of src.matchAll(/AbortSignal\.timeout\(\s*([A-Za-z0-9_]+)\s*\)/g)) {
      const ms = resolveMs(src, argument);
      if (ms === null) {
        assert.fail(
          `${name} passes ${argument} to AbortSignal.timeout() and this test cannot resolve it to a number. `
          + `Either inline the value or route the request through requestJson — an unresolvable budget is how `
          + `a 300 s ceiling hid behind a 560 s constant.`);
      }
      assert.ok(ms < UNDICI_HEADERS_CAP_MS,
        `${name} declares a ${ms} ms budget via AbortSignal.timeout(), but undici stops waiting for response `
        + `headers at ${UNDICI_HEADERS_CAP_MS} ms whatever the signal says. Use requestJson (worker-http.mjs).`);
    }
  }
});

/**
 * Every client's ceiling must sit ABOVE the worker's own hard timeout, not just below undici's cap.
 *
 * The ladder test above reads ONE hardcoded path, `capture-screenreader-dataset.mjs`, so it could not see
 * that `capture-real-pages.mjs` capped at 300 s against a 520 s hard timeout -- inverted, on the client that
 * captures REAL pages, which are the pages most likely to need the full budget. A real page that used its
 * budget was killed by the host before the worker's own backstop and dropped with no retry, so the corpus
 * was silently biased toward small simple pages: exactly the axis the real-page corpus exists to add.
 *
 * The undici check in the test above and this one look similar and are not: that one is about a ceiling the
 * transport imposes regardless of what you asked for, this one is about asking for less than the thing you
 * are waiting on can take. A client can satisfy either and violate the other.
 *
 * Matches `timeoutMs:` as well as `AbortSignal.timeout(...)`, because the offending client used the former
 * and neither existing pattern looked for it.
 */
test("the shared client ceiling sits above the worker's hard timeout", () => {
  // Read from source, not imported, for the same reason the ladder above reads its host rung from source:
  // a hardcoded copy here would keep asserting the old number after somebody lowered the real one.
  const here = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(here, "..", "..", "..", "worker-fleet", "src", "worker-http.ts"), "utf8");
  const declared = src.match(/CAPTURE_CLIENT_TIMEOUT_MS\s*=\s*([\d_]+)/);
  assert.ok(declared, "CAPTURE_CLIENT_TIMEOUT_MS is gone from worker-http.mjs — has it been renamed?");
  const ms = Number(declared[1].replace(/_/g, ""));
  assert.ok(ms > CAPTURE_HARD_TIMEOUT_DEFAULT_MS,
    `clients wait ${ms} ms but the worker's hard timeout is ${CAPTURE_HARD_TIMEOUT_DEFAULT_MS} ms. The `
    + `client would give up first, so a capture that used its budget is reported as a client failure.`);
});

/**
 * THE LADDER MUST COVER THE COMPLETE SERVER-SIDE HANDLER, NOT ONLY THE CAPTURE ATTEMPT INSIDE IT —
 * architecture-audit.md §14.5 item 2.
 *
 * `runCapture` (server.mjs) spends up to `DESKTOP_PREPARE_TIMEOUT_MS` clearing the desktop BEFORE the
 * hard-timeout-wrapped capture attempt even starts, and the two run SEQUENTIALLY -- so the true worst case
 * a worker can legitimately take is prepare + hard timeout, not the hard timeout alone. The test above only
 * ever compared the client ceiling against `CAPTURE_HARD_TIMEOUT_DEFAULT_MS`, so it could not see this rung
 * even though it was already the exact shape it exists to catch: a client that gives up before the worker
 * finishes legitimate work reports that work as a failure.
 */
test("the shared client ceiling covers desktop preparation PLUS the hard timeout, not the hard timeout alone", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const clientSrc = readFileSync(join(here, "..", "..", "..", "worker-fleet", "src", "worker-http.ts"), "utf8");
  const declaredCeiling = clientSrc.match(/CAPTURE_CLIENT_TIMEOUT_MS\s*=\s*([\d_]+)/);
  assert.ok(declaredCeiling, "CAPTURE_CLIENT_TIMEOUT_MS is gone from worker-http.mjs — has it been renamed?");
  const ceilingMs = Number(declaredCeiling[1].replace(/_/g, ""));

  const worstCaseServerMs = DESKTOP_PREPARE_MS + CAPTURE_HARD_TIMEOUT_DEFAULT_MS;
  assert.ok(ceilingMs > worstCaseServerMs,
    `the client waits ${ceilingMs} ms, but the worker's own worst case is ${DESKTOP_PREPARE_MS} ms of desktop `
    + `preparation PLUS ${CAPTURE_HARD_TIMEOUT_DEFAULT_MS} ms of capture = ${worstCaseServerMs} ms, `
    + `sequentially. A client that gives up first reports legitimate worker-side work as a client failure.`);
  // The clients import the constant from the INSTALLED fleet, which nothing above reads: the laid source and the package.json range can drift apart.
  assert.ok(CAPTURE_CLIENT_TIMEOUT_MS > worstCaseServerMs,
    `the installed fleet's client waits ${CAPTURE_CLIENT_TIMEOUT_MS} ms, below the worker's worst case of ${worstCaseServerMs} ms`);
});

/**
 * A MOVED CLIENT'S BUDGET IS ITS WAIT, NOT A PER-CAPTURE TIMEOUT (A11-263).
 *
 * A client that submits a fleet job does not send a capture, so it has no ceiling to set below the worker's worst case: the service sends each capture with the shared client's
 * ceiling (asserted above). What it does carry is how long it will wait for the job, `A11Y_FLEET_WAIT` or `--wait=`, read through `fleetInputs`, and that wait is bounded by
 * `fleet job wait`, which always ends. So the assertion for these files is the absence of a ceiling of their own, and the presence of the wait: a `timeoutMs` or
 * `DATASET_CAPTURE_TIMEOUT_MS` reappearing in one would be a second, unrelated budget that the ladder above cannot see.
 */
test("a moved capture client takes its budget from its wait and declares no per-capture ceiling", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const scripts = join(here, "..", "..", "scripts");
  const harnesses = join(here, "..", "harnesses");
  const moved = [
    join(here, "capture-screenreader-dataset.mjs"),
    join(here, "capture-real-pages.mjs"),
    join(scripts, "evidence-check.ts"),
    // Step 4: the gates and the one-box harnesses go through `runFleetClient`, which reads the wait through `fleetInputs`.
    join(here, "repeat-capture.mjs"),
    join(scripts, "stability-gate.ts"),
    join(scripts, "gate-probe-order.ts"),
    join(scripts, "bench-capture.ts"),
    join(harnesses, "capture-check.ts"),
    join(harnesses, "capture-fixtures.ts"),
    join(harnesses, "occurrence-verdict-stability.ts"),
    join(harnesses, "page-identity-rate.ts"),
  ];
  for (const file of moved) {
    // The one `timeoutMs` that is not a capture ceiling: `capture-check.ts`'s in-process mode asks whether a worker is serving on this machine with a 2 s local `/health` probe.
    const src = readFileSync(file, "utf8").replace(/timeoutMs:\s*2000\b/g, "");
    assert.match(src, /fleetInputs\(|runFleetClient\(/, `${file} must read its budget from its wait (fleetInputs, or runFleetClient, which reads it)`);
    assert.doesNotMatch(src, /timeoutMs:|AbortSignal\.timeout\(\s*[A-Za-z_]|DATASET_CAPTURE_TIMEOUT_MS/,
      `${file} declares a per-capture ceiling of its own; a moved client submits a job and the service owns that budget`);
  }
});

/**
 * No client may declare a capture ceiling of its OWN: it takes the shared one, which the tests above hold above the worker's true worst case.
 *
 * The ladder test at the top reads ONE hardcoded path, so it could not see that seven clients capped at
 * 300-320 s against a 520 s hard timeout: `compare-workers`, `bench-capture`, `evidence-check`,
 * `repeat-capture`, `capture-real-pages`, `capture-check` and `page-identity-rate`. The client gave up
 * first, so a capture the worker would have finished was reported as a client failure and dropped.
 *
 * On the generated corpus nothing noticed -- a 1,338-byte page finishes in seconds. On REAL pages it
 * silently discarded whatever used its budget, biasing the real-page corpus toward small simple pages:
 * exactly the axis that corpus exists to add.
 *
 * This is a DIFFERENT check from the undici one above. That is about a ceiling the transport imposes
 * whatever you ask for; this is about asking for less than the thing you are waiting on can take. A client
 * can satisfy either and violate the other, which is how these seven passed for so long.
 *
 * Matches `timeoutMs:` as well as `AbortSignal.timeout(...)`, because every one of the seven used the
 * former and neither existing pattern looked for it.
 *
 * Every number is refused, not only one that is too low today: `DATASET_CAPTURE_TIMEOUT_MS` defaulted to a number that was
 * above the worker's worst case when it was written, and stayed there when the worker's hard timeout rose past it.
 */
test("no capture client declares a capture ceiling as a number of its own", () => {
  const clients = captureClients();
  assert.ok(clients.length >= 3, `only found ${clients.length} capture clients; the discovery walk is broken`);

  for (const [name, src] of clients) {
    const [ms] = ownCeilings(src);
    assert.equal(ms, undefined,
      `${name} declares its own ${ms} ms capture ceiling. Import CAPTURE_CLIENT_TIMEOUT_MS from @a11ign/screenreader-fleet/worker-http `
      + "instead: a copied number is right only until the worker's hard timeout moves.");
  }
});

test("the own-ceiling scan refuses a copied number and accepts the shared constant", () => {
  const send = "captureTolerantly({ timeoutMs: CAPTURE_TIMEOUT_MS });";
  const copied = `const CAPTURE_TIMEOUT_MS = Number(process.env.DATASET_CAPTURE_TIMEOUT_MS || 620_000);\n${send}`;
  const shared = `const CAPTURE_TIMEOUT_MS = localCaptureTimeoutMs(process.env.DATASET_CAPTURE_TIMEOUT_MS, CAPTURE_CLIENT_TIMEOUT_MS);\n${send}`;
  assert.deepEqual(ownCeilings(copied), [620_000]);
  assert.deepEqual(ownCeilings(shared), []);
  const half = CAPTURE_HARD_TIMEOUT_DEFAULT_MS / 2;
  assert.deepEqual(ownCeilings(`captureTolerantly({ timeoutMs: ${half} });`), [half], "half the hard timeout is already a capture's ceiling");
});

/** The capture ceilings a source declares as numbers. An unresolvable name is the shared constant's, and under half the hard timeout is a page fetch or a probe, not a capture. */
function ownCeilings(src: string): number[] {
  return [...src.matchAll(/(?:timeoutMs:\s*|AbortSignal\.timeout\(\s*)([A-Za-z0-9_]+)/g)]
    .map(([, argument]) => resolveMs(src, argument))
    .filter((ms): ms is number => ms !== null && ms >= CAPTURE_HARD_TIMEOUT_DEFAULT_MS / 2);
}

/** A literal, or a `const NAME = <number>` / `Number(process.env.X || <number>)` in the same file. */
function resolveMs(src: string, argument: string): number | null {
  // `15_000` is a literal too. Without the separator strip this fell through to the identifier branch,
  // failed to resolve, and reported a perfectly good 15 s page fetch as an unresolvable budget — a guard
  // that cries wolf gets deleted, which is worse than one that never fired.
  if (/^\d[\d_]*$/.test(argument)) return Number(argument.replace(/_/g, ""));
  const declared = src.match(new RegExp(`const\\s+${argument}\\s*=\\s*([^;]+);`));
  if (!declared) return null;
  const literal = declared[1].replace(/_/g, "").match(/(\d+)\s*\)?\s*$/);
  return literal ? Number(literal[1]) : null;
}

/**
 * THE ACTIVATION RUNG — #677 part 2. The ladder above protects what runs LAST from what runs FIRST; this
 * is the same protection one level in, inside the structural phase.
 */
test("the activation leaves at least as much as it takes, for the sweeps that follow it", () => {
  // `POST_READ_RESERVE_MS`'s own comment says the reserve "cannot guarantee a huge formField sweep AND the
  // tail, so it is sized for the tail". This is the other end of that trade: bound the formField sweep so
  // the tail is not starvable by it, rather than reserving more for a tail that cannot be protected.
  const now = 1_000_000;
  const captureDeadline = now + DEFAULT_BUDGET_MS;
  const stops = activationDeadline(captureDeadline, now);
  assert.ok(stops > now, "the activation gets a budget, not zero");
  assert.ok(captureDeadline - stops >= stops - now,
    "graphic, link, list, frame and postSubmit must keep at least what the activation is granted — on the "
    + "IKEA capture that starved them, they got none");
});

test("the activation rung sits INSIDE the read-through's reserve, not beside it", () => {
  // Ordering, asserted rather than assumed, exactly as `budgetLadderIsSound` does for the outer three.
  // The activation runs after the read-through, so its deadline must fall between the read-through's and
  // the capture's — a rung outside the ladder is a number that looks bounded and is not.
  const now = 1_000_000;
  const captureDeadline = now + DEFAULT_BUDGET_MS;
  const readStops = readThroughDeadline(captureDeadline, now);
  const activationStops = activationDeadline(captureDeadline, readStops);
  assert.ok(readStops < activationStops && activationStops < captureDeadline,
    `read-through ${readStops - now} < activation ${activationStops - now} < capture ${DEFAULT_BUDGET_MS}`);
});

/**
 * THE CENSUS OF SUBMITTERS (A11-263, step 4): the clients that send no capture of their own are counted here, so the floor above can fall to the three that do without anyone
 * reading the fall as a client lost. A lab client that dispatches a capture either sends it (and is in the walk above, with its ceiling checked) or submits a job (and is here, with
 * its wait checked). The positive control is the population floor: it fails if the census finds nothing.
 */
test("every lab client that dispatches a capture is either a sender in the walk above or a submitter counted here", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const submitters = sourceFiles({ root: LAB_ROOT })
    .filter(([path]) => /\.(mjs|ts)$/.test(path) && !/\.test\./.test(path) && !path.includes(join("src", "fleet")))
    .filter(([, src]) => /\b(?:runFleetClient|submitJob)\(/.test(src))
    .map(([path]) => path);
  assert.ok(submitters.length >= 9, `only found ${submitters.length} submitters; the census is broken, not the codebase clean`);
  const senders = captureClients().map(([path]) => path);
  for (const path of submitters) assert.ok(!senders.includes(path), `${path} both submits a job and sends a capture itself`);
  void here;
});
