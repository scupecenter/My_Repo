# feat(web): map marker option, dots instead of towers (DB-D)

Spec note for PR #1041, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): map marker option, dots instead of towers (DB-D)
- Base branch: `main`
- Size: 10 files changed, 32 insertions(+), 6 deletions(-)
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
- en (2): extra_map_dot, extra_map_dot_hint
- ar (2): extra_map_dot, extra_map_dot_hint

## Tests added
- the dot marker option draws the lights without the tower series and keeps the pulse and the late ring (DB-5) (`apps/web/src/components/siteMap.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/siteMap.ts`
- `apps/web/src/lib/uiExtras.ts`
Tests:
- `apps/web/src/components/siteMap.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-map-dot-markers.md`
- `docs/reference/relations-map.md`
- `docs/spec/map-dot-markers.md`
