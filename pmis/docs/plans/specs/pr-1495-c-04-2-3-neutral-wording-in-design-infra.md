# C-04 (2/3): neutral wording in design, infra, tools and tests comments

Spec note for PR #1495, extracted from the diff against its base branch (`feat/c04-neutral-1`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: C-04 (2/3): neutral wording in design, infra, tools and tests comments
- Base branch: `feat/c04-neutral-1`
- Size: 52 files changed, 359 insertions(+), 98 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1020_finance_aging_bands.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- fhs.aging_band
- fhs.aging_band_hint
- fhs.aging_drop
- fhs.aging_add_hint
- fhs.aging_add

## Strings added (key names)
- en (12): thresholds_note, aging_days, aging_band, aging_band_hint, aging_drop, aging_add, aging_add_hint, grant, grant_title, grant_note, granted, grant_unresolved
- ar (12): thresholds_note, aging_days, aging_band, aging_band_hint, aging_drop, aging_add, aging_add_hint, grant, grant_title, grant_note, granted, grant_unresolved

## Tests added
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)
- S5: the invoice aging bands are a list of 2 to 6 bounds in Settings (`apps/web/src/pages/financeAgingBands.test.tsx`)
- adds a bound, removes one, and keeps at least two (`apps/web/src/pages/financeAgingBands.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1020_finance_aging_bands/migration.sql`
- `apps/api/src/finance-hub/finance-hub.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/settings/FinanceHubSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1020_finance_aging_bands.sql`
- `design/prototype-v2/data.js`
- `infra/backup/db-backup-check.sh`
- `infra/backup/db-backup.sh`
- `infra/backup/db-common.sh`
- `infra/backup/db-dump.sh`
- `infra/backup/db-restore.sh`
- `infra/backup/files-backup.sh`
- `infra/backup/files-restore.sh`
- `infra/backup/test-db-backup.sh`
- `infra/backup/test-files-backup.sh`
- `tools/capacity-sizer/README.md`
- `tools/data-reset/reset-project-data-quarantine.sh`
- `tools/data-reset/reset-project-data.sh`
- `tools/data-reset/reset-project-data.sql`
- `tools/dev-setup.sh`
- `tools/install/README.md`
- `tools/install/install-clamav.sh`
- `tools/install/install-db-backup.sh`
- `tools/install/install-file-backup.sh`
- `tools/install/install-ubuntu.sh`
- `tools/install/reset-two-factor.sh`
- `tools/install/update.sh`
- `tools/master-import/README.md`
- `tools/master-import/fill-templates.py`
Tests:
- `apps/api/test/finance-hub.test.ts`
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/pages/financeAgingBands.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `tests/db-security/cases/B1_p3.sql`
- `tests/db-security/cases/E13_master_create_sites.sql`
- `tests/db-security/cases/E3_gate_moved_past_no_microwave.sql`
- `tests/db-security/cases/E6_moved_past_site_rfi.sql`
- `tests/db-security/run.mjs`
- `tests/ops/reset-project-data.test.mjs`
Docs:
- `docs/changelog-fragments/2026-11-29-finance-aging-bands.md`
- `docs/changelog-fragments/2026-12-01-c04-neutral-comments-tools.md`
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/reference/relations-map.md`
