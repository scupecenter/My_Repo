# fix(web): Lists/OtherReminders/CustomWidgets missing error+loading states

Spec note for PR #2628, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): Lists/OtherReminders/CustomWidgets missing error+loading states
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/settings/CustomWidgets.tsx`
- `apps/web/src/pages/settings/Lists.tsx`
- `apps/web/src/pages/settings/OtherReminders.tsx`
- `apps/web/src/pages/settings/settingsStatesAudit.test.tsx`
## Tests
- `apps/web/src/pages/settings/settingsStatesAudit.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-settings-states-2.md`
