# a11y: role=alert on the duplicate-stage message (stacked on #1948)

Spec note for PR #2641, written from the diff of its own commits (not already on main or on its base branch `feat/eng23-approval-engine`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: a11y: role=alert on the duplicate-stage message (stacked on #1948)
- Head branch: `a11y/ae-dup-alert`; base branch: `feat/eng23-approval-engine`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Own commits: 1
  - e43fb8a266 a11y: role=alert on the duplicate-stage message (stacked on #1948)

## Files
API:
- none

Web:
- `apps/web/src/pages/settings/ApprovalEngineSettings.tsx`

Database:
- none

Tests:
- none

Docs:
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-04-ae-dup-alert.md`

Other:
- none

## Not done
- Anything not listed in the files above. No behaviour beyond the diff is specified here.
- Open questions the PR does not settle are for the owner to add under this heading.
