# N-068: collapsible groups and Site-page sections (stacks on #694)

Spec note for PR #1882, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-068: collapsible groups and Site-page sections (stacks on #694)
- Base branch: `main`
- Size: 10 files changed, 157 insertions(+), 47 deletions(-)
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
- none

## Strings added (key names)
- en (27): weekly_draft_hint, sec_summary, sec_gantt, sec_identity, sec_pending, sec_fields, panel_tabs, gadgets_title, gadgets_note, gadgets_bar, gadget_back_to_top, gadget_back_to_top_hint, gadget_focus_mode, gadget_focus_mode_hint, gadget_quick_bar, gadget_quick_bar_hint, gadget_collapse_all, gadget_collapse_all_hint, gadget_focus_on, gadget_focus_off, gadget_collapse, gadget_expand, gadget_top, gadget_group_headers, gadget_group_headers_hint
- ar (27): weekly_draft_hint, sec_summary, sec_gantt, sec_identity, sec_pending, sec_fields, panel_tabs, gadgets_title, gadgets_note, gadgets_bar, gadget_back_to_top, gadget_back_to_top_hint, gadget_focus_mode, gadget_focus_mode_hint, gadget_quick_bar, gadget_quick_bar_hint, gadget_collapse_all, gadget_collapse_all_hint, gadget_focus_on, gadget_focus_off, gadget_collapse, gadget_expand, gadget_top, gadget_group_headers, gadget_group_headers_hint

## Tests added
- CollapsibleSection (N-068) (`apps/web/src/components/CollapsibleSection.test.tsx`)
- renders an open details wrapper with its title by default (`apps/web/src/components/CollapsibleSection.test.tsx`)
- falls back to a plain always-open wrapper when the site-sections switch is off (`apps/web/src/components/CollapsibleSection.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/Board.tsx`
- `apps/web/src/components/CollapsibleSection.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/navGadgets.ts`
- `apps/web/src/pages/Site.tsx`
Tests:
- `apps/web/src/components/CollapsibleSection.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-collapsible-groups.md`
