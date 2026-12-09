# PR 2177 plan: AI-3: throttle wrong calendar-feed links per address, ops note for webhook, mail outbox and web push delivery

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Spec: docs/plans/specs/pr-2177-feat-ai3-ics-throttle-ops-notes.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.

## Done (verified 2026-12-09)

- Changes landed as one PR: PR #2177 merged 2026-12-05.
- CI green before the merge, tests cover the per-address throttle with the 429 answer: apps/api/test/calendar-feed.test.ts.
- Ops notes for the webhook, the mail outbox and web push delivery: docs/ops/calendar-feed.md and docs/ops/integration-delivery.md.
