A local worker VM run of `training:capture` takes the shared `CAPTURE_CLIENT_TIMEOUT_MS` in place of its own `620_000`. `DATASET_CAPTURE_TIMEOUT_MS` still overrides it. The ladder test now refuses any capture client that declares its ceiling as a number.

Run from the lab root. A bare lab checkout installs nothing, so the block lays the two files' imports in a temporary directory, at the fleet and worker versions `ci.yml` lays.

Acceptance:

```bash
bash -c 'set -e; T=$(mktemp -d); trap "rm -rf \"${T:?}\"" EXIT; mkdir -p "$T/packages/lab" "$T/packages/worker-fleet" "$T/packages/nvda-worker"; cp -R src scripts package.json "$T/packages/lab"; git clone -q --depth 1 -b v0.11.0 https://github.com/a11ign/screenreader-fleet.git "$T/fleet"; git clone -q --depth 1 -b v0.13.0 https://github.com/a11ign/screenreader-worker.git "$T/worker"; cp -R "$T/fleet/src" "$T/packages/worker-fleet"; cp -R "$T/worker/src" "$T/packages/nvda-worker"; echo v0.13.0 > "$T/packages/nvda-worker/.layer-ref"; npm install -s --no-save --no-package-lock --no-audit --no-fund --prefix "$T" @a11ign/screenreader-fleet@0.11.0 @a11ign/screenreader-worker@0.13.0; cd "$T/packages/lab"; node --test src/training/budget-ladder.test.ts src/training/capture-local-vm.test.ts'
```
