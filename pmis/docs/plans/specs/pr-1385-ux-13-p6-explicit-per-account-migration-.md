# UX-13 p6: explicit per-account migration choice

Spec note for PR #1385, extracted from the diff against its base branch (`feat/ux13-p5-cleanup`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-13 p6: explicit per-account migration choice
- Base branch: `feat/ux13-p5-cleanup`
- Size: 36 files changed, 887 insertions(+), 126 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1402_user_memory.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (14): title, body, summary_records, summary_filters_one, summary_filters_other, summary_toggles_one, summary_toggles_other, summary_join, import, defer, decline, note, reopen, reopen_hint
- ar (14): title, body, summary_records, summary_filters_one, summary_filters_other, summary_toggles_one, summary_toggles_other, summary_join, import, defer, decline, note, reopen, reopen_hint

## Tests added
- saves per kind; import inserts a kind the server lacks and merges per entry otherwise (server entries win), repeats as a no-op (`apps/api/test/ux13-storage.test.ts`)
- takes the server memory as the truth (without writing it into the legacy keys) and saves later changes (`apps/web/src/components/MemorySync.test.tsx`)
- is server-backed even when the server has no records yet: changes save to the server and the legacy keys are never read for state or written (`apps/web/src/components/MemorySync.test.tsx`)
- MigrationChoice (UX-13 phase 6) (`apps/web/src/components/MigrationChoice.test.tsx`)
- offers the choice once and never touches the network or the legacy keys before the person answers (`apps/web/src/components/MigrationChoice.test.tsx`)
- a decline is per account: account a is left alone, account b on the same browser is still asked (`apps/web/src/components/MigrationChoice.test.tsx`)
- imports only after the person confirms the data is theirs; the server copy wins and nothing is deleted (`apps/web/src/components/MigrationChoice.test.tsx`)
- a failed import shows the error and keeps the choice pending for a later load (`apps/web/src/components/MigrationChoice.test.tsx`)
- asks again once the defer window has ended (`apps/web/src/components/MigrationChoice.test.tsx`)
- two accounts, one browser: after a confirms and signs out, b is asked fresh and the legacy keys stay untouched (`apps/web/src/components/MigrationChoice.test.tsx`)
- stays quiet when this browser holds no legacy data (`apps/web/src/components/MigrationChoice.test.tsx`)
- reopens manually from the profile even after a decline, while legacy data is still there (`apps/web/src/components/MigrationChoice.test.tsx`)
- precedence: the saved server value decides; the browser key is never a fallback (phase 6 hardening) (`apps/web/src/components/TogglesSync.test.tsx`)
- a failed profile request keeps the legacy keys untouched and never falls back to them (`apps/web/src/components/TogglesSync.test.tsx`)
- the cache is bound to the account: one account never reads another account\ (`apps/web/src/lib/appearance.test.ts`)
- the legacy unscoped pmis.appearance key is inert: never read (`apps/web/src/lib/appearance.test.ts`)
- shared-browser isolation (UX-13 phase 6 hardening) (`apps/web/src/lib/legacyIsolation.test.ts`)
- before confirmation the legacy keys are invisible to live state and nothing writes them (`apps/web/src/lib/legacyIsolation.test.ts`)
- two accounts, one browser: the confirmed account keeps its legacy motion; the other account never sees it, before or after a sign-out (`apps/web/src/lib/legacyIsolation.test.ts`)
- the explicit choice can still read the legacy data for an import while live state ignores it (`apps/web/src/lib/legacyIsolation.test.ts`)
- migrationChoice markers (UX-13 phase 6) (`apps/web/src/lib/migrationChoice.test.ts`)
- is per account: a decision of one account never suppresses the choice of another account on the same browser (`apps/web/src/lib/migrationChoice.test.ts`)
- defers for the documented window and asks again once it ends (`apps/web/src/lib/migrationChoice.test.ts`)
- stays quiet after an import or a decline, and never treats a stored marker of another shape as decided (`apps/web/src/lib/migrationChoice.test.ts`)
- manual reopen goes through the registered opener and clears nothing (`apps/web/src/lib/migrationChoice.test.ts`)
- legacyMigrationPayload (UX-13 phase 6) (`apps/web/src/lib/migrationChoice.test.ts`)
- is null on a clean browser (`apps/web/src/lib/migrationChoice.test.ts`)
- collects the unscoped legacy record memory, recent filters and off toggles (`apps/web/src/lib/migrationChoice.test.ts`)
- ignores empty legacy stores (`apps/web/src/lib/migrationChoice.test.ts`)
- toggleImportPatch (server copy wins) (`apps/web/src/lib/migrationChoice.test.ts`)
- offers only the dimensions the profile does not hold yet (`apps/web/src/lib/migrationChoice.test.ts`)
- defaults to auto; a saved choice goes to the profile, and the browser key is written alongside only after confirmed ownership (`apps/web/src/lib/motion.test.ts`)
- the old browser key is honored only for the account that confirmed ownership on this browser, and is never deleted (`apps/web/src/lib/motion.test.ts`)
- exports only the frozen legacy browser store, and only for the explicit migration choice (`apps/web/src/lib/recordMemory.test.ts`)
- is on by default, the server value (cached appearance) decides, and the old browser key is never a fallback (`apps/web/src/lib/toggles.test.ts`)
- a change applies at once and is pushed to the profile, without writing the shared legacy key (`apps/web/src/lib/toggles.test.ts`)

## Files
Code:
- `apps/api/prisma/migrations/1402_user_memory/migration.sql`
- `apps/web/src/components/MemorySync.tsx`
- `apps/web/src/components/MigrationChoice.tsx`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/TogglesSync.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/appearance.ts`
- `apps/web/src/lib/migrationChoice.ts`
- `apps/web/src/lib/migrationState.ts`
- `apps/web/src/lib/motion.ts`
- `apps/web/src/lib/recordMemory.ts`
- `apps/web/src/lib/toggles.ts`
- `apps/web/src/main.tsx`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/pages/Profile.tsx`
- `contracts/openapi.yaml`
- `db/sql/1402_user_memory.sql`
Tests:
- `apps/api/test/ux13-storage.test.ts`
- `apps/web/src/components/MemorySync.test.tsx`
- `apps/web/src/components/MigrationChoice.test.tsx`
- `apps/web/src/components/RowKeys.test.tsx`
- `apps/web/src/components/Shell.skip.test.tsx`
- `apps/web/src/components/SiteMasterGrid.test.tsx`
- `apps/web/src/components/TogglesSync.test.tsx`
- `apps/web/src/lib/appearance.test.ts`
- `apps/web/src/lib/legacyIsolation.test.ts`
- `apps/web/src/lib/migrationChoice.test.ts`
- `apps/web/src/lib/motion.test.ts`
- `apps/web/src/lib/recordMemory.test.ts`
- `apps/web/src/lib/toggles.test.ts`
- `apps/web/src/pages/CopyLink.test.tsx`
- `apps/web/src/pages/savedViews.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-ux13-p6-migration-choice.md`
- `docs/specs/browser-to-server-storage.md`
