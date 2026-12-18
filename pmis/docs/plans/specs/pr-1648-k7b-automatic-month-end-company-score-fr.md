# K7b: automatic month-end company score freeze (definer read, option 1)

Spec note for PR #1648, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: K7b: automatic month-end company score freeze (definer read, option 1)
- Base branch: `main`
- Size: 13 files changed, 952 insertions(+), 116 deletions(-)
- Class: Behavior-changing: touches apps/api, db
- Migration: 1600_company_score_auto_freeze.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- company score job functions (`apps/api/test/company-score-auto-freeze.test.ts`)
- refuse every context except the company_score_freeze job (`apps/api/test/company-score-auto-freeze.test.ts`)
- answers on a real signed session of the job and refuses a signed session of another job or of the API (`apps/api/test/company-score-auto-freeze.test.ts`)
- the job reads aggregates per company, not rows, and the writer takes only the month that just ended (`apps/api/test/company-score-auto-freeze.test.ts`)
- automatic freeze (`apps/api/test/company-score-auto-freeze.test.ts`)
- freezes the month that ended once, with the score the company page shows, and a second run writes nothing (`apps/api/test/company-score-auto-freeze.test.ts`)
- is listed in the job registry, so a System Admin can switch it off (`apps/api/test/company-score-auto-freeze.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1600_company_score_auto_freeze/migration.sql`
- `apps/api/src/contractors/company-score-freeze.job.ts`
- `apps/api/src/contractors/company-score.core.ts`
- `apps/api/src/contractors/company-score.service.ts`
- `apps/api/src/contractors/contractor-performance.service.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `db/sql/1600_company_score_auto_freeze.sql`
Tests:
- `apps/api/test/company-score-auto-freeze.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-company-score-auto-freeze.md`
- `docs/reference/relations-map.md`
