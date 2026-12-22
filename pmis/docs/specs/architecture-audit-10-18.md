# Architecture audit items 10–18 — completion (2026-12-21)

One row per item: the single owner, where it lives, and what this carrier
(#4068, existing; #4066 for item 10) adds. Nothing parallel is built;
merged work is not rebuilt. #4060 is untouched (frozen) and #3497 stays
absolutely last. Registers are PMO-layer: one register, two perspectives.

| # | Item | Owner | State |
|---|---|---|---|
| 10 | iOS unsigned does not install | Connect Mobile / App Marketplace (#4066) | Signing (manual/automatic, sealed profile), install/update/recovery and notifications in Settings; unsigned builds are scan-pending and never activated; `mobile_sealed_inventory()` is not callable by the app role — only the admin and runner-token/OIDC doors. |
| 11 | #3497 rename, 4799 files dirty | #3497 | Rebuild over everything, absolutely last, after every `pmis/` carrier. Not touched here. |
| 12 | Monolith, no module boundaries | architecture gate | Merged gate (web→api ban, app.module ceiling, PMO→engines→DB, raw-SQL ratchet) **plus** declared layers for all 130 api modules (`module-boundaries.mjs`), engine→upper import ratchet, and a shrink-only import-cycle (SCC) ratchet. A new module fails CI until declared with its layer/engine link. |
| 13 | Engine duplication | engines hub | Merged `engine_registry` (one owner per concern, duplicate/missing blocks) **plus** a code-side owner map: a new `*-engine` module that is not a declared owner fails CI; legacy doors stay behind their switches. |
| 14 | Double-source registers | central PMO registers (#4068; contracts/benefits in #4011) | One register, two perspectives: PMO sees all authorized projects, a project sees only its rows, no leakage in list, counts, search, direct id, history, versions, comments, duplicate-check or legacy-conversion (two-project test in this carrier). #4011 contracts/benefits keep the same rule in SQL (`pmo_contracts_register` / `pmo_benefits_register`, restrictive RLS, byte-identical mirrors) — verified, not rebuilt. |
| 15 | Three-layer logic + duplicated mirror | architecture gate | One source per layer, generated mirrors, drift fails CI: SQL migration → `pmis/db/sql` mirror (`sync-mirrors.sh` writes and prunes orphans, `check-mirrors.sh` fails on missing/differing/orphan); Prisma views the SQL (one `@@map` per model, no duplicated table, every mapped table created by a migration); OpenAPI → generated `schema.d.ts` with path **and operation** parity (the missing `DELETE /settings/alert-rules/{id}` operation is restored; 2537/2537). |
| 16 | Multiple settings levels | settings registry | Merged one registry / one read door / one write door with owner, scope, default, screen and consumers **plus** a gate failing any direct settings-table write from `api/src`. Consumers read through the resolver; the admin only chooses, activates and adds data. |
| 17 | Fragmented automation, no event bus | automation registry (PMO) | Merged one intake door + canonical dedupe + transactional outbox (4297) **plus** 4298: monotonic `seq`, canonical `subject_key`, head-of-line ordered drain, visible dead letters (`automation_event_bus_json`, Settings card), audited idempotent replay, effective disable, and the seeded-OFF hourly `automation_event_bus` tick. Full settings stay the existing orchestration switches (master/event_intake/outbox/batch/max-attempts/retry-minutes, all OFF by default). |
| 18 | Single-node operation | worker job gate | Merged `PROCESS_ROLE=worker` + job registry **plus** the single-operation advisory lock wired into the steering, automation-flows and event-bus passes (replicated workers run one pass per code; the loser skips). Role/pool/settings/monitoring stay the existing worker, job-registry panel and job-runs history. |

Activation only: every switch above is a screen setting with a safe
default, an owner, a scope and a disable effect; no code is needed after
an admin activates. CI exact-head, audit, sequential merge and
operational acceptance remain separate gates.
