Moves `CORE_REF` to a11ign/a11ign main `b51bfba2`, past a11ign/a11ign#5787, which repointed the core's `release.yml` to call `hey-proxie/toolchain` (where `a11ign/toolchain` moved on 2026-12-18). `manifest-repository-check.test.ts` reads the core's `release.yml` at `CORE_REF`, so its expected call follows to `hey-proxie/toolchain` in the same change (lab#178 had kept it on the old path until this bump).

Acceptance:

```bash
bash -c 'set -euo pipefail; grep -qE "^  CORE_REF: b51bfba29cc59355e919abe459ff02f30ff4f4a9$" .github/workflows/ci.yml'
bash -c 'set -euo pipefail; grep -q "uses: hey-proxie/toolchain/.github/workflows/release-per-merge.yml@" src/packaging/manifest-repository-check.test.ts'
```
