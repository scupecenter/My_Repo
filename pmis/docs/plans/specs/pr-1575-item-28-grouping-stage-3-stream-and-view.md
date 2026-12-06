# Item 28 grouping stage 3: stream and view filter every Gantt layout over the one stage grouping

Spec note for PR #1575, extracted from the diff against its base branch (`item28-grouping`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 28 grouping stage 3: stream and view filter every Gantt layout over the one stage grouping
- Base branch: `item28-grouping`
- Size: 6 files changed, 53 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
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
- SiteGantt stream and view filters (item 28 stage 3) (`apps/web/src/components/SiteGantt.test.tsx`)
- a stream narrows every layout over the same stage grouping (`apps/web/src/components/SiteGantt.test.tsx`)
- a view narrows the tasks the same way (`apps/web/src/components/SiteGantt.test.tsx`)

## Files
Code:
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/components/SiteTaskGantt.tsx`
- `apps/web/src/pages/Site.tsx`
Tests:
- `apps/web/src/components/SiteGantt.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-item28-grouping-stage3.md`
- `docs/specs/gantt-grouping-consolidation.md`
