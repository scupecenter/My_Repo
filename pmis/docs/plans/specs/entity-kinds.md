# Entity registry (FR-1, F1)

Problem: records point at other records of different kinds (site, company, task, snag, document, warehouse item, register record, person), and every place keeps its own fixed list of kinds (CHECK lists on watches and labels, a switch in the related panel, hard-coded hrefs).

Design (additive, no permission change):
- `entity_kinds` (migration 0921): per kind the table and id column, label / state / site / region expressions (alias `t`), the permission module that governs reading it, an href template (`{id}`, `{site_id}`), whether the related panel supports it, active flag, order, version. Seeded by migration only; the application role cannot write the table.
- `entity_ref(kind, id)`: label, state, site, region and href of one record, as the caller (security invoker). RLS still applies. It is not an access check: callers still check the module and region (same rule as the related panel).
- `GET /entity-kinds` (signed in): names, module, href template. `PATCH /settings/entity-kinds/{kind}`: name, Arabic name, active flag, order only (reason, If-Match, audited). A kind is hidden, never deleted. Settings > Registers > Entity kinds.
- `watches.entity_type` and `user_label_links.kind` now reference the catalogue (the same two values are in it). This is the first step of replacing per-table kind lists; the other polymorphic tables (locks, levels, status transitions) touch permissions or approvals and are NOT changed here (separate go-back).
- The related panel keeps its code list of supported kinds; a test checks every one has `has_related` in the catalogue.

Registers adjusted: none. Reuses: the settings write pattern (If-Match, reason, audit), the data reset plan (KEEP), the existing related panel.

## Rollout (decRC-1)

Every place that keeps its own list of the kinds one record can point at, and its state here:

- `watches.entity_type` CHECK list - APPLIED in this PR: the list becomes a foreign key to `entity_kinds` (same two values accepted today).
- `user_label_links.kind` CHECK list - APPLIED in this PR: same treatment.
- The related panel's code switch (`apps/api/src/relations/entity-related.service.ts`, `entity-related.rules.ts`; the web `EntityKind` union in `apps/web/src/api/entityRelated.ts`) - KEPT in code by design: the panel renders server-driven groups and hrefs, and the test added here (`entity-kinds.test.ts`) fails the build when a supported kind lacks `has_related` in the catalogue. The catalogue is the name/active/order source; the switch stays the row-query source.
- `entity_locks` (locks), approval `levels`, `status_transitions` - NOT APPLIED here: these touch permissions or approvals and follow the spec's own exclusion; a separate go-back needs the owner's go.
- `audit_log.entity_type` - NOT APPLIED: a free-text history column, not a kind list; rewriting history is out of scope.
- `x_inbox`/follow helpers read `watches` only, so they follow the watches change with no edit of their own.
- Web two-kind targets (`FollowButton`, `RecordTools`: site vs record) - NOT kind lists; unchanged.
