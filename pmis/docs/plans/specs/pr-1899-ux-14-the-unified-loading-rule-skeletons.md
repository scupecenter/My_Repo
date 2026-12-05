# UX-14: the unified loading rule (skeletons at final size, one-time count-up, quiet refreshes, spinners in buttons)

Spec note for PR #1899, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-14: the unified loading rule (skeletons at final size, one-time count-up, quiet refreshes, spinners in buttons)
- Base branch: `main`
- Size: 31 files changed, 769 insertions(+), 36 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1940_loading_polish.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.loading_title
- ui.loading_note
- ui.loading_enabled
- ui.loading_level
- ui.loading_level_hint

## Strings added (key names)
- en (7): loading_title, loading_note, loading_enabled, loading_level, loading_level_full, loading_level_subtle, loading_level_hint
- ar (7): loading_title, loading_note, loading_enabled, loading_level, loading_level_full, loading_level_subtle, loading_level_hint

## Tests added
- loading polish in Settings > Screens > Interface (${c.locale}) (`apps/web/e2e/loading-polish.spec.ts`)
- CountUp (UX-14) (`apps/web/src/components/CountUp.test.tsx`)
- counts from zero to the value once when the first load arrives (`apps/web/src/components/CountUp.test.tsx`)
- does not count again when a refresh brings the same value (`apps/web/src/components/CountUp.test.tsx`)
- swaps a changed value quietly, with no count-up (`apps/web/src/components/CountUp.test.tsx`)
- shows the final number at once when the polish is off or motion is reduced (`apps/web/src/components/CountUp.test.tsx`)
- shows the final number at once under reduced motion (`apps/web/src/components/CountUp.test.tsx`)
- renders the placeholder for a missing value (`apps/web/src/components/CountUp.test.tsx`)
- EChart loading polish (UX-14) (`apps/web/src/components/echart.test.tsx`)
- holds a chart-shaped skeleton until the engine is ready (`apps/web/src/components/echart.test.tsx`)
- draws the entrance once, then slides new values instead of redrawing (`apps/web/src/components/echart.test.tsx`)
- rebuilds when the chart shape changes (bars to a ring), because a merge cannot morph them (`apps/web/src/components/echart.test.tsx`)
- freezes the motion when the loading polish is switched off (`apps/web/src/components/echart.test.tsx`)
- shortens the motion at the subtle level (`apps/web/src/components/echart.test.tsx`)
- a level change after the draw only retunes the motion, without a rebuild (`apps/web/src/components/echart.test.tsx`)
- LoadingSkeleton variants (UX-14) (`apps/web/src/components/states-loading.test.tsx`)
- list (default), text and table draw their shapes at the final size (`apps/web/src/components/states-loading.test.tsx`)
- chart draws a row of bars of mixed heights, the shape of the chart that is coming (`apps/web/src/components/states-loading.test.tsx`)
- level subtle (or the switch off) keeps static blocks without the shimmer sweep (`apps/web/src/components/states-loading.test.tsx`)
- QueryFallback (UX-14) (`apps/web/src/components/states-loading.test.tsx`)
- shows a short list skeleton while data is on its way (`apps/web/src/components/states-loading.test.tsx`)
- with the polish off shows the plain loading line (`apps/web/src/components/states-loading.test.tsx`)
- a failed read still shows the error state, never a skeleton (`apps/web/src/components/states-loading.test.tsx`)
- Loading polish settings (`apps/web/src/pages/settings/loadingPolish.test.tsx`)
- a System Admin turns the polish off with a reason (`apps/web/src/pages/settings/loadingPolish.test.tsx`)
- a System Admin picks the subtle level with a reason (`apps/web/src/pages/settings/loadingPolish.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1940_loading_polish/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/CountUp.tsx`
- `apps/web/src/components/EChart.tsx`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/States.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/loadingPolish.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/dashboardHubCards.tsx`
- `apps/web/src/pages/dashboardKpis.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1940_loading_polish.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/loading-polish.spec.ts`
- `apps/web/src/components/CountUp.test.tsx`
- `apps/web/src/components/echart.test.tsx`
- `apps/web/src/components/states-loading.test.tsx`
- `apps/web/src/pages/settings/loadingPolish.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-loading-polish.md`
- `docs/customer/README.md`
- `docs/customer/loading-polish.md`
- `docs/reference/relations-map.md`
