# Settings review gaps (the owner approved 2026-11-27)

Status (checked against main 2026-12-04): not determined. It names too few identifiers or paths to check in code (only 1 or 2, found); read the code for the current behavior.

Gap 1: the measure rule of a weight item is built with fields (method, tasks picked from the workflow in force, milestone plan, central flag) instead of raw JSON. The server checks the same shape at publish (`weight_set_errors`, migration 0552) and answers 422 for broken JSON at save. Gaps 2 to 8 follow in their own PRs.
