# Plan: a message thread about a record (2026-12-03)

Spec: docs/plans/specs/message-related.md. One draft PR from `main`, branch `feat/message-related`, migration 4333 (assigned range 4330-4379).

1. `db/sql/4333_message_related.sql` and its byte-identical prisma mirror: columns + checks, `msg_can_see_related`, `msg_start` replaced, owners and grants.
2. Prisma model `MessageThread` gains the two fields.
3. API: schema, `start`, per-reader `resolveRelated` on list and thread; contract 0.15.4333 (Versions line only, `info.version` untouched), regenerated `schema.d.ts` (additive-only).
4. Web: composer picker (kind, site, task of site, register + record search), chips in list and thread, EN + AR, mocks.
5. Tests: pure API file checks; web vitest for the composer-to-chip flow.
6. Docs: this plan, the spec, `docs/customer/message-related.md`, HANDOVER line, Arabic changelog fragment.

Not in scope: editing the record of an existing thread, more kinds (snag, document, company), a panel of the threads about one record (the reverse direction).
