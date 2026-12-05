# DS-7 + UX-1: command bar v2 (icons, badges, key hints, claim and release)

Spec note for PR #895, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: DS-7 + UX-1: command bar v2 (icons, badges, key hints, claim and release)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/CommandPalette.test.tsx`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/lib/quickCreate.ts`
- `apps/web/src/pages/Messages.tsx`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
## Tests
- `apps/web/src/components/CommandPalette.test.tsx`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
## Docs
