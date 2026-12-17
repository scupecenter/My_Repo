# feat(web): scanTarget, exact code to record resolver

Spec note for PR #1558, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): scanTarget, exact code to record resolver
- Base branch: `main`
- Size: 8 files changed (prepared on main 0b9d15be653d in wave11 prep; insertions/deletions in the prepared diff)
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
- en (3): keyboard, not_found, ambiguous
- ar (3): keyboard, not_found, ambiguous

## Tests added
- scanTarget (`apps/web/src/lib/scanTarget.test.ts`)
- matches the exact code only: ANT-9 never lists ANT-900 (`apps/web/src/lib/scanTarget.test.ts`)
- reads a link or a kind:code label as the code, and an alias (serial) as a name of the record (`apps/web/src/lib/scanTarget.test.ts`)
- says ambiguous for two records with one code and none when empty or unknown, with the message key (`apps/web/src/lib/scanTarget.test.ts`)

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/scanTarget.ts`
Tests:
- `apps/web/src/lib/scanTarget.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-scan-target.md`
- `docs/specs/scan-target.md`
