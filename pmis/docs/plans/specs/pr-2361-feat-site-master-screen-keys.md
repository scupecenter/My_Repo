# PR 2361: DAY1-6 code part: web sends site-master-<menu> screen keys (saved views + filter builder)

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.
Type: Behavior change (API and/or web code).

## What it does
- Revert HANDOVER row for #2361 (skip-list item)
- HANDOVER row for #2361
- Regenerate schema.d.ts from openapi.yaml
- chore(contract): bump claim 0.15.4632->0.15.5087 (1L) (contract number collision, F5)
- DAY1-6 code part: web sends site-master-<menu> screen keys (saved views + filter builder)

## Where it changes
Web screens and components:
- `apps/web/src/pages/Sites.tsx`

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/web/src/pages/filterBuilder.test.tsx`
- `apps/web/src/pages/savedViewsSiteMaster.test.tsx`
- `apps/web/src/pages/siteWideView.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.

## Done (verified 2026-12-09)

- Sites.tsx sends site-master-<menu> screen keys for filter and saved views (lines 269, 272)
- filterBuilder.test.tsx, savedViewsSiteMaster.test.tsx, siteWideView.test.tsx
- PR #2361 MERGED
