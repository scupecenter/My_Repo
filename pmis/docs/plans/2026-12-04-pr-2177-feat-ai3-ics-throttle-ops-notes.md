# PR 2177 plan: AI-3: throttle wrong calendar-feed links per address, ops note for webhook, mail outbox and web push delivery

Spec: docs/plans/specs/pr-2177-feat-ai3-ics-throttle-ops-notes.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
