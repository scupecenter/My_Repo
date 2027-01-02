# Architecture audit 10-18 completion (2026-12-21, #4068)

- Item 17: migration 4298 completes the one automation event bus over the
  4297 outbox — monotonic seq, canonical subject_key, head-of-line ordered
  drain, visible dead letters with audited idempotent replay on
  Settings > Automation, effective disable, seeded-OFF hourly
  automation_event_bus tick. All switches OFF by default.
- Item 18: the single-operation advisory lock now wraps the steering,
  automation-flows and event-bus passes (one pass per code across
  replicated workers).
- Items 12/13/15/16: declared module layers for all 130 api modules with
  cycle and engine-import ratchets, one declared engine owner per concern,
  orphan-mirror and Prisma @@map drift failures, and a ban on direct
  settings-table writes from api/src. Spec: docs/specs/architecture-audit-10-18.md.
- Items 14/15 completion: duplicate-check and legacy-conversion now follow
  the same perspective/one-project scope as every other register read (no
  count, site code or proposal leaks across projects); contract drift is
  checked per operation, not per path, and the generated client regains
  `DELETE /settings/alert-rules/{id}`; every Prisma `@@map` table must be
  created by a migration; `sync-mirrors.sh` prunes orphan mirrors; the
  architecture boundary/drift unit tests are wired into quality-tools CI.
