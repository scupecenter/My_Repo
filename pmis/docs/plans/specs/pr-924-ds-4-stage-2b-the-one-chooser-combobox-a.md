# DS-4 stage 2b: the one Chooser (Combobox and PeoplePicker call it)

Spec note for PR #924, written in the verification pass from the diff against its base branch (feat/ds4-stage2a). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: DS-4 stage 2b: the one Chooser (Combobox and PeoplePicker call it)
- Base branch: `feat/ds4-stage2a`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/AccessGuide.tsx`
- `apps/web/src/components/Combobox.tsx`
- `apps/web/src/components/PeoplePicker.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/taskTiming.test.tsx`
- `apps/web/src/components/ui/Chooser.tsx`
- `apps/web/src/components/ui/chooser.test.tsx`
- `apps/web/src/components/ui/index.ts`
- `apps/web/src/pages/Messages.tsx`
- `apps/web/src/pages/accessGuide.test.tsx`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
- `apps/web/src/pages/settings/AccessExplanation.tsx`
## Tests
- `apps/web/e2e/messages.spec.ts`
- `apps/web/e2e/screenshotsMsg.spec.ts`
- `apps/web/src/components/taskTiming.test.tsx`
- `apps/web/src/components/ui/chooser.test.tsx`
- `apps/web/src/pages/accessGuide.test.tsx`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
- `apps/web/src/pages/settings/AccessTransparency.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-ds4-chooser-people.md`
- `docs/reference/ds4-chooser-people-rollout.md`
