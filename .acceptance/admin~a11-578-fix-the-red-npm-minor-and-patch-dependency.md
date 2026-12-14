Closes A11-578

Carries the four updates of a11ign/lab#176 (`@a11ign/judge` 0.5.12, `@a11ign/scorer` 0.3.9, `a11ign` 0.10.22, `@a11ign/toolchain` 0.17.0) with the change toolchain 0.16.0 requires of each consumer: `dependabot-auto.yml` regenerated onto `workflow_run`, both Octo STS policies bound to `main`'s ref and `workflow_run`, and the trigger guard's exemption for that file removed.

Acceptance:

```bash
# ci.yml's drift check, at the toolchain package.json names (workflow identical to `--write`, both policies as it requires)
bash -c 'd=$(mktemp -d) && npm install --no-save --no-package-lock --no-audit --no-fund --prefix "$d" "@a11ign/toolchain@$(jq -r ".devDependencies[\"@a11ign/toolchain\"]" package.json)" && node "$d/node_modules/@a11ign/toolchain/dist/dependabot-config.mjs" --check --root . ; rc=$?; rm -rf "${d:?}"; exit $rc'
# both policies: the event, main's ref with lab's ids, and the approve policy's actor pin
grep -qxF '  event_name: workflow_run' .github/chainguard/dependabot-approve.sts.yaml
grep -qxF '  event_name: workflow_run' .github/chainguard/dependabot-guard.sts.yaml
grep -qxF 'subject: repo:a11ign@320310787/lab@1388789618:ref:refs/heads/main' .github/chainguard/dependabot-approve.sts.yaml
grep -qxF 'subject_pattern: repo:a11ign@320310787/lab@1388789618:ref:refs/heads/main' .github/chainguard/dependabot-guard.sts.yaml
grep -qxF '  actor_id: "49699333"' .github/chainguard/dependabot-approve.sts.yaml
# the trigger guard, with no exemption (node:test; its one import besides node's own is `yaml`)
bash -c 'd=$(mktemp -d) && cp -R .github src package.json "$d" && npm install --no-save --no-package-lock --no-audit --no-fund --prefix "$d/src" yaml@2 && node --test "$d/src/packaging/auto-arm-octo-sts.test.ts"; rc=$?; rm -rf "${d:?}"; exit $rc'
```
