# Media settings: show and link the existing thumbnail limit (follow-up of #421, no second limit)

Spec note for PR #1851, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Media settings: show and link the existing thumbnail limit (follow-up of #421, no second limit)
- Base branch: `main`
- Size: 6 files changed, 10 insertions(+)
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
- en (2): th_rate_note, th_rate_open
- ar (2): th_rate_note, th_rate_open

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/MediaSettings.tsx`
Tests:
- `apps/web/src/pages/library/Media.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-media-thumb-limit-link.md`
