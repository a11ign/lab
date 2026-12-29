---
"@a11ign/lab": patch
---

A link press recorded as not measured (`routeChange.announced: null`) is no longer read as silence. `check-signals` calls such a capture a hole (`NO CAPTURES`) and gives the error: a bad one where it said `BLIND`, a good one where it said `OK`. `gate:stability` and `evidence:check` compare `null` in `announced` or `nextFocusAfter` as not measured, never as `""`.
