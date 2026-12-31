---
"@a11ign/lab": patch
---

A local worker VM run of `training:capture` waits as long as the shared capture client (`CAPTURE_CLIENT_TIMEOUT_MS`), not a number of its own. `DATASET_CAPTURE_TIMEOUT_MS` still overrides it.
