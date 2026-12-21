## 2026-12-09: ERP linkage - the Integration backend (PR-A)

### Added
- A transactional outbox (9572): every register change is written in the same transaction, only when the master switch is on; the incremental feed and the deletion-tombstone feed with a cursor (9575) for an API token with the read-only `integrations:read` permission.
- Inbound (9573): create / match / update-or-create modes and batches of operations; a conflict is recorded for every differing field — no automated policy ever writes to the register, and the approval chain is the only writer.
- Outbound (9574/9579): a full-payload envelope with the delivery ID (the idempotency key), contract-version pinning, field masking, a retry policy per connection, dead letters and capped automatic rescheduling, and the subscriptions register as outbound targets.
- The scheduler (9576): one heartbeat every minute (off by default) for scheduled runs, retries and monitoring credential expiry. Reconciliation against an external-system snapshot and rollback as a compensating flow only (9577). Data-defined EDI templates with a seeded generic REST/JSON template and the attachments channel (9578).
- A new permission key `admin.integrations` (view/edit); the web screens are in PR-B, built on this branch.
- The full "Integration" section for linking with any ERP system: connections, machine identities, section settings in four scopes, all off by default and working only when the admin activates them. Full documentation in `docs/spec/erp-linkage.md`. No change to any existing behavior.

### Security
- Migration 9581: FORCE ROW LEVEL SECURITY on the twelve linkage tables; no policy on any of them, so access stays through the doors only, as before.
- Security review 2026-12-10: the outbox claim/done/purge doors work only with a signed job context (`integration_fanout` for claim and done, `integration_tick` for purge); and a call gate for the two feeds, the shared reader and reading connection health in the style of the BI feed (a signed actor + the `feeds.enabled` switch + the `feeds.owner_ids` owner list in the same section settings), with an audit line for every read.

- Additional security hardening: the internal automation functions are restricted to their signed jobs (integration_tick, integration_send and integration_fanout), the remaining internal write functions are marked with a documented grant-gate marker, with literal FORCE ROW LEVEL SECURITY on the twelve integration tables.
