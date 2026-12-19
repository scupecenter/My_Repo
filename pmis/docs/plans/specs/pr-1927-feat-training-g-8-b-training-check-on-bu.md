# feat(training): G-8 b, training check on bulk assign, copy and Matrix save

Spec note for PR #1927, extracted from the diff against its base branch (`feat/g8-training-assign-warning`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(training): G-8 b, training check on bulk assign, copy and Matrix save
- Base branch: `feat/g8-training-assign-warning`
- Size: 36 files changed, 694 insertions(+), 216 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1501_status_update_teams_list.sql
- Contract (`contracts/openapi.yaml`): changed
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
- en (1): publish_anyway
- ar (1): publish_anyway

## Tests added
- G-8 (b): the training check on bulk-assign (`apps/api/test/assignments.test.ts`)
- does nothing until the Settings screen was saved, then warns (409 training_warning), goes on with training_ack and refuses (422 training_missing) while block is on (`apps/api/test/assignments.test.ts`)
- G-8 (b): the training check on assignment copy (`apps/api/test/assignments.test.ts`)
- warns (409 training_warning) on a real copy once the check is saved, never on a preview, and goes on with training_ack (`apps/api/test/assignments.test.ts`)
- migration level words (`apps/api/test/health.test.ts`)
- compares the recorded level with the shipped one (`apps/api/test/health.test.ts`)
- reads the newest folder name of a migrations directory (`apps/api/test/health.test.ts`)
- GET /health (`apps/api/test/health.test.ts`)
- answers words for the database, migrations, storage and the PDF engine, and nothing else (`apps/api/test/health.test.ts`)
- G-8 (b): the training check on a Matrix save (`apps/api/test/matrix.test.ts`)
- warns (409 training_warning) for a new assignee once the check is saved, goes on with training_ack, and checks nobody before it is saved (`apps/api/test/matrix.test.ts`)
- the team is the StatusUpdateTeam list (1424, audit B7): a list-added team posts; a deactivated team is refused but stays filterable (`apps/api/test/x-status.test.ts`)
- status updates: the team select reads the Settings list (${locale}) (`apps/web/e2e/status-update-teams.spec.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1501_status_update_teams_list/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/assignments/assignments.service.ts`
- `apps/api/src/health/health-checks.ts`
- `apps/api/src/mail/mail.controller.ts`
- `apps/api/src/matrix/matrix.service.ts`
- `apps/api/src/status-updates/status-updates.service.ts`
- `apps/api/src/training-assignment/training-check.ts`
- `apps/web/src/api/admin.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AssignDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.lists.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Matrix.tsx`
- `apps/web/src/pages/StatusUpdates.tsx`
- `apps/web/src/pages/UserDetail.tsx`
- `contracts/openapi.yaml`
- `db/sql/1501_status_update_teams_list.sql`
- `tools/install/README.md`
- `tools/install/health-gate.sh`
- `tools/install/install-ubuntu.sh`
- `tools/install/update.sh`
Tests:
- `apps/api/test/assignments.test.ts`
- `apps/api/test/health.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/x-status.test.ts`
- `apps/web/e2e/status-update-teams.spec.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-health-p2.md`
- `docs/changelog-fragments/2026-12-01-status-update-teams-list.md`
- `docs/changelog-fragments/2026-12-02-training-check-other-paths.md`
- `docs/specs/g8-training-check-other-paths.md`
