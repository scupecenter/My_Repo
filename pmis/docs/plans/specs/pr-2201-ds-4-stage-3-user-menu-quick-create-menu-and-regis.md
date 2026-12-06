# DS-4 stage 3: user menu, quick-create menu and register split New on Menu

Spec note for PR #2201, written from the diff of its own commits (not already on main or on its base branch `feat/ds4-menus-batch`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: DS-4 stage 3: user menu, quick-create menu and register split New on Menu
- Head branch: `feat/ds4-stage3-menus-rest`; base branch: `feat/ds4-menus-batch`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Own commits: 4
  - 8fbd6f2070 DS-4 stage 3 menus: user menu, quick-create menu and the register split New button use Menu
  - a5d82499ee i18n: drop the earlier duplicate JSON key entries (the last one already wins at runtime, no text changes)
  - abd724345f fix the main merge: resolve the AlertRules, ExportSchedules and Shell hunks by hand (both sides kept)
  - 56a2b604bd fix(web): dedupe PageHeader imports, add missing TemplateExportMenu imports, optional Menu label on text lines

## Files
API:
- none

Web:
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/SplitNewButton.tsx`
- `apps/web/src/components/TemplateExportMenu.tsx`
- `apps/web/src/components/ui/Menu.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`

Database:
- none

Tests:
- `apps/web/src/components/ui/menu.test.tsx`

Docs:
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-03-ds4-menus-rest.md`

Other:
- none

## Not done
- Anything not listed in the files above. No behaviour beyond the diff is specified here.
- Open questions the PR does not settle are for the owner to add under this heading.
