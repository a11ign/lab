The guard of the nightly ruleset read finds the step that mints the token either way, `octo-sts/action` or `scripts/octo-sts-exchange.ts`, and asks the same of both.

Run from the lab root. The test reads a11ign's files, so the block lays it over a11ign at `CORE_REF` and at `main`.

Acceptance:

```bash
bash -c 'set -e; L=$PWD; T=$(mktemp -d); trap "rm -rf \"${T:?}\"" EXIT; npm install -s --no-save --no-package-lock --no-audit --no-fund --prefix "$T" yaml@2.9.1; git clone -q https://github.com/a11ign/a11ign.git "$T/core"; for ref in 87d89fdec2c26b9fb3d2e8dd99160ec8c52f9dc1 origin/main; do git -C "$T/core" checkout -q "$ref"; mkdir -p "$T/core/packages/lab/src/packaging"; cp "$L/src/packaging/nightly-ruleset-read.test.ts" "$T/core/packages/lab/src/packaging/"; ln -sfn "$T/node_modules" "$T/core/node_modules"; (cd "$T/core" && node --test packages/lab/src/packaging/nightly-ruleset-read.test.ts); rm "$T/core/packages/lab/src/packaging/nightly-ruleset-read.test.ts"; done'
```
