# Table batch 11: number sequences, sequence versions on StandardTable

Spec note for PR #1277, extracted from the diff against its base branch (`feat/table-batch-10`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 11: number sequences, sequence versions on StandardTable
- Base branch: `feat/table-batch-10`
- Size: 55 files changed, 1057 insertions(+), 146 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 996_card_mode_defaults.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- seq.col_key
- seq.col_for
- seq.col_pattern
- seq.col_reset
- seq.col_next
- seq.col_preview
- seq.col_active
- wh.no
- wh.yes
- common.edit
- studio.seq_version
- studio.seq_live
- studio.seq_status
- studio.lock_mode
- health.job
- health.outcome
- health.started

## Strings added (key names)
- en (23): cols_search, cols_all, cols_none, cols_count, show_cards, show_full, summary, aggregate, agg_sum, agg_avg, agg_min, agg_max, agg_count, group_by, group_none, group_hint, group_blank, source_col, status_col, cards, cards_hint, cards_off, cards_line
- ar (23): cols_search, cols_all, cols_none, cols_count, show_cards, show_full, summary, aggregate, agg_sum, agg_avg, agg_min, agg_max, agg_count, group_by, group_none, group_hint, group_blank, source_col, status_col, cards, cards_hint, cards_off, cards_line

## Tests added
- the cards section (0996): screens that keep the table and the two key lines, closed, saved on its own (`apps/api/test/ui-features.test.ts`)
- phone cards: every StandardTable screen is listed in Settings > Screens > Interface (`apps/web/src/components/cardScreens.test.ts`)
- lists each screen key used by a StandardTable (`apps/web/src/components/cardScreens.test.ts`)
- has no duplicate keys and only valid ids (`apps/web/src/components/cardScreens.test.ts`)
- DS-3 phone cards (0996) (`apps/web/src/components/phoneCards.test.tsx`)
- shows cards on a phone with the default lines, and the toggle opens the full table (`apps/web/src/components/phoneCards.test.tsx`)
- shows the table on a wide screen (`apps/web/src/components/phoneCards.test.tsx`)
- the settings editor turns a screen off and sets its lines (`apps/web/src/components/phoneCards.test.tsx`)
- table batch 10 uses StandardTable (`apps/web/src/pages/tableBatch10.test.ts`)
- table batch 11 uses StandardTable (`apps/web/src/pages/tableBatch11.test.ts`)
- table batch 9 uses StandardTable (`apps/web/src/pages/tableBatch9.test.ts`)
- TA-3 summary row rollout (`apps/web/src/pages/tableSummaryRollout.test.tsx`)
- the stock table sums each balance column and counts the rows on demand (`apps/web/src/pages/tableSummaryRollout.test.tsx`)
- the movements table sums the quantity column (`apps/web/src/pages/tableSummaryRollout.test.tsx`)
- the site warehouse section sums the need lines (`apps/web/src/pages/tableSummaryRollout.test.tsx`)
- column chooser: search narrows the list, None keeps the pinned column, All brings everything back, drag moves a column (TA-1) (`apps/web/src/pages/tables.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0996_card_mode_defaults/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/components/PhoneCards.tsx`
- `apps/web/src/components/SiteDispatch.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/logs/OnlineSessions.tsx`
- `apps/web/src/pages/settings/GecolHlcCounts.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/MatrixCoverage.tsx`
- `apps/web/src/pages/settings/NumberSequences.tsx`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/SequenceSettings.tsx`
- `apps/web/src/pages/settings/SlaTasksPanel.tsx`
- `apps/web/src/pages/settings/SystemHealth.tsx`
- `contracts/openapi.yaml`
- `db/sql/996_card_mode_defaults.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/cardScreens.test.ts`
- `apps/web/src/components/phoneCards.test.tsx`
- `apps/web/src/pages/gecolHlcCounts.test.tsx`
- `apps/web/src/pages/matrixCoverage.test.tsx`
- `apps/web/src/pages/tableBatch10.test.ts`
- `apps/web/src/pages/tableBatch11.test.ts`
- `apps/web/src/pages/tableBatch9.test.ts`
- `apps/web/src/pages/tableSummaryRollout.test.tsx`
- `apps/web/src/pages/tables.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-cards-screens.md`
- `docs/changelog-fragments/2026-11-29-table-batch-1.md`
- `docs/changelog-fragments/2026-11-29-table-cards.md`
- `docs/changelog-fragments/2026-11-29-table-columns.md`
- `docs/changelog-fragments/2026-11-29-table-groupby.md`
- `docs/changelog-fragments/2026-11-29-table-summary.md`
- `docs/changelog-fragments/2026-11-30-table-batch-10.md`
- `docs/changelog-fragments/2026-11-30-table-batch-11.md`
- `docs/changelog-fragments/2026-11-30-table-batch-8.md`
- `docs/changelog-fragments/2026-11-30-table-batch-9.md`
- `docs/changelog-fragments/2026-12-02-table-summary-rollout.md`
