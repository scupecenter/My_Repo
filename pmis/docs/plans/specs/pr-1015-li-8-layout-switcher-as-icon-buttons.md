# LI-8: layout switcher as icon buttons

Spec note for PR #1015, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LI-8: layout switcher as icon buttons
- Base branch: `main`
- Size: 24 files changed, 345 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1042_layout_switch.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.layout_switch_title
- ui.layout_switch_note
- ui.layout_switch_style
- layout.style_icons
- layout.style_menu
- ui.layout_switch_max

## Strings added (key names)
- en (7): more, style_icons, style_menu, layout_switch_title, layout_switch_note, layout_switch_style, layout_switch_max
- ar (7): more, style_icons, style_menu, layout_switch_title, layout_switch_note, layout_switch_style, layout_switch_max

## Tests added
- layout switcher icons (${c.locale}) (`apps/web/e2e/layout-switch.spec.ts`)
- LI-8: with the icon style the modes are icon buttons beside the panel button, and one click picks (`apps/web/src/components/LayoutPanel.test.tsx`)
- LI-8: modes beyond the limit are listed in the panel under More views (`apps/web/src/components/LayoutPanel.test.tsx`)
- LI-8: the menu style keeps the list inside the panel (`apps/web/src/components/LayoutPanel.test.tsx`)
- the toolbar shows the view icons and one Layout button after the count and before New; List, Wide table, Grid and Board are icon buttons, Map is under More views, and the list stays the default (`apps/web/src/pages/registerLayouts.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1042_layout_switch/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/IconSegmented.tsx`
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1042_layout_switch.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/layout-switch.spec.ts`
- `apps/web/e2e/w2-register-views.spec.ts`
- `apps/web/e2e/walk-layout-panel.spec.ts`
- `apps/web/src/components/LayoutPanel.test.tsx`
- `apps/web/src/pages/registerLayouts.test.tsx`
- `apps/web/src/pages/registers.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-layout-switch.md`
- `docs/customer/README.md`
- `docs/customer/layout-switcher.md`
- `docs/reference/relations-map.md`
