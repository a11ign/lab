The gates in lab read a link press that was not measured (`routeChange.announced: null`) as not measured, never as silence.

`check-signals` calls such a capture, good or bad, a hole for `link-status-silent`, `route-title-stale` and `skip-link-inert`. `gate:stability` and `evidence:check` tell it from `""`. Neither test reads a corpus.

Run from the lab root. A bare lab checkout installs nothing, so the packages are resolved from the core checkout, as other acceptance files here do.

Acceptance:

```bash
bash -c 'T=$(mktemp -d) && cp -R src package.json "$T" && ln -s "$HOME/repos/a11y-witness/node_modules" "$T/node_modules" && cd "$T" && node --test src/training/unmeasured-evidence.test.ts src/capture/route-announcement-leak.test.ts; rc=$?; rm -rf "${T:?}"; exit $rc'
```
