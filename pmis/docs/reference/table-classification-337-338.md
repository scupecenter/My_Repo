# Table classification and weak-component review (PR #4530, items 337+338)

Recount from the real source on this tree: every migration folder under
`pmis/apps/api/prisma/migrations` (1134 folders), parsed by
`pmis/tools/quality/architecture/generate-diagrams.mjs` — the same parser
that generates the relations-map foreign-key appendix. Reproduce with
`node pmis/tools/quality/architecture/generate-diagrams.mjs --weak-components`.
The machine-checkable classification of every component is
`pmis/docs/reference/weak-components.json`; `--check` (already run by the
merge-gate workflow) recomputes the graph and fails on any unclassified
or stale component, so a new island cannot land unreviewed.

## What 177 / 619 means now

The audit figure "177 weak components, largest 619" is not reproducible
from the migration source, before or after this PR:

- main-equivalent tree (this tree without the 999999x migrations):
  807 tables, 166 components, largest 622, 150 isolated singletons.
- this tree, static FK graph: 814 tables, 1301 foreign keys
  (68 dynamic inside DO/EXECUTE/VALUES), 173 components, largest 622,
  157 isolated singletons, 15 small components (2-4 tables).
- this tree, runtime graph (static FKs plus the 161 fixed FKs migration
  99999983_rls_fk_closure adds at install for typed `*_id` columns whose
  parent is confirmed): 146 components, largest 659, 136 singletons,
  9 small components.

So the 177/619 count must have used a different node set (views, temp
or partition objects counted as tables, or a partial FK set); it is
superseded by the recount above. The earlier draft of this file
(190 components / largest 539 / 167 singletons, and references to a
migration 9999996) was wrong and is replaced by this version; the FK
closure migration in this PR is 9999999, the entity registry is
9999992, audit/relations automation is 9999991, CHECK completion is
9999994.

## Classification result

Every one of the 172 non-core static components is classified in
weak-components.json; unclassified = 0.

- Linked into the core by the 9999999 closure: 27 components,
  37 tables (including the 4-table support component, linked by
  `support_tickets.reporter_id -> users`, added to the explicit parent
  map in 9999999 because `support_ticket_create` writes `app_actor()`
  into it, migration 9704). Each entry lists its linking columns.
- Intentional islands after the closure: 145 components, 155 tables —
  98 standalone-domain, 22 log/history, 15 settings/catalogue,
  5 queue/outbox, 5 polymorphic/link. Each entry carries its reason:
  seeded settings read by key, append-only logs/queues written by
  doors, polymorphic (kind, id) targets guarded by the entity registry
  (9999992), external-integration state with text identifiers, or a
  standalone domain register with no typed `*_id` binding to a
  confirmed parent. No island is force-linked to a guessed parent.
- The 9 remaining small components (team_scope_match trio,
  client_import, contract_schemas, installation_backups, job_runs,
  plc_budgets, pmo_scenarios, sla_e2e_bounds,
  staff_registry_visibility) are internally linked and intentional
  for the reasons recorded per component in the JSON.

## Runtime authority

After install, the live per-table class is `entity_table_classification`
(refreshed by `entity_table_classification_refresh()` in 9999999), every
`*_id` column without a fixed FK is registered in `entity_link_registry`
with disposition and reason (self-check in 9999999 fails the migration
if any `*_id` has neither FK nor registration), and both are surfaced
by `EnginesService.entityReports()`. The JSON classification is the
static review record the merge gate enforces; the registry tables are
the runtime record.
