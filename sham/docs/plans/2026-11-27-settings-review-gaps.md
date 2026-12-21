# Settings review gaps (the owner approved 2026-11-27)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Gap 1: the measure rule of a weight item is built with fields (method, tasks picked from the workflow in force, milestone plan, central flag) instead of raw JSON. The server checks the same shape at publish (`weight_set_errors`, migration 0552) and answers 422 for broken JSON at save. Gaps 2 to 8 follow in their own PRs.
