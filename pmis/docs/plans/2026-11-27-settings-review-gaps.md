# Settings review gaps (the owner approved 2026-11-27)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Gap 1: the measure rule of a weight item is built with fields (method, tasks picked from the workflow in force, milestone plan, central flag) instead of raw JSON. The server checks the same shape at publish (`weight_set_errors`, migration 0552) and answers 422 for broken JSON at save. Gaps 2 to 8 follow in their own PRs.

## Done (verified 2026-12-09)

- migration 0552_weight_rule_check (weight_set_errors)
- pages/AccessReview.tsx
- settingsChangePreview.test.tsx
- PR #214 MERGED
