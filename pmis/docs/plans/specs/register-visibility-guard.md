# Register read-visibility guard (LH-6)

Status (checked against main 2026-12-04): a visibility guard exists in `apps/api/src/site-master/site-master.service.ts` and `apps/web/src/visibilityGuard.test.ts`. Whether every register is covered was not checked.

Order: (1) this guard, report only; (2) the list of differences goes to review; (3) the visibility change itself, only after the list is reviewed. This PR is step 1.

Files: `tools/check-register-visibility.mjs`, `tools/register-visibility-baseline.json`, a report step in `.github/workflows/ci.yml`.
