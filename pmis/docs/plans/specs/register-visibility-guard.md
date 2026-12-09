# Register read-visibility guard (LH-6)

Status (checked against main 2026-12-09): 3 of 5 points executed, 2 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

1. Step 2: the list of differences goes to review. Missing: no review record found on main
2. Step 3: the visibility change itself, only after review. Missing: not done; baseline file still carries the differences



Order: (1) this guard, report only; (2) the list of differences goes to review; (3) the visibility change itself, only after the list is reviewed. This PR is step 1.

Files: `tools/check-register-visibility.mjs`, `tools/register-visibility-baseline.json`, a report step in `.github/workflows/ci.yml`.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Step 1: tools/check-register-visibility.mjs guard, report only | tools/check-register-visibility.mjs |
| 2 | Baseline file tools/register-visibility-baseline.json | file exists on main |
| 3 | Report step in ci.yml | .github/workflows/ci.yml line 271 runs the guard |
