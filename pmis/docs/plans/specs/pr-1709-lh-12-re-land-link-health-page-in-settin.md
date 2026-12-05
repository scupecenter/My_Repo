# LH-12 re-land: Link health page in Settings (of #1209)

Spec note for PR #1709, extracted from the diff against its base branch (`feat/l3-link-health`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-12 re-land: Link health page in Settings (of #1209)
- Base branch: `feat/l3-link-health`
- Size: 9 files changed, 137 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- links.health_title
- links.health_links
- links.health_orphans
- links.health_empty
- links.health_export
- links.health_search
- links.health_show
- links.enforce
- links.health_add
- links.health_none

## Strings added (key names)
- en (11): section_registers_link-health, health_links, health_export, health_search, health_show, health_show_all, health_show_broken, health_show_empty, health_show_healthy, health_add, health_none
- ar (11): section_registers_link-health, health_links, health_export, health_search, health_show, health_show_all, health_show_broken, health_show_empty, health_show_healthy, health_add, health_none

## Tests added
- LinkHealthPanel page (LH-12) (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- totals, lists the worst link first, filters and searches, and offers the empty records too (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/LinkHealthPanel.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
Tests:
- `apps/web/src/pages/settings/LinkHealthPanel.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-link-health-page.md`
- `docs/ops/link-health-page.md`
