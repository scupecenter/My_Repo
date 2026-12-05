# Impact view: what depends on a record (contract 0.15.1100)
Status: built in this PR. Additive, read only. No table, no migration, no grant, no permission key, no setting.

## Why
Before a record is voided, cancelled or merged, nothing told the person what hangs on it. The Related records panels (0.15.904, 0324) list the links but sit away from the action.

## What
- `GET /entities/{kind}/{id}/impact` (site, company, task, snag, document, warehouse_item) and `GET /registers/{register_key}/records/{entity_id}/impact`.
- Entities: the existing related reader (`EntityRelatedService.related`) summed: tasks, snags, documents, warehouse movements, register records.
- Register records: the link reader (`record_related`, both directions, by link field), the document slots of the record (`register_entity_id`) and the task it points at (`task_id`).
- Same visibility as the readers it reuses: the view right and regions of each part's own module; a part the caller may not read is left out whole, with no id, title or count. 404 when the anchor is not readable.
- Answer: `total`, `truncated` (any group at its row cap, so the total is a lower bound), `has_dependents`, and groups (group, register_key, direction to/from, count, first items).

## Where it shows
- The Void dialog of a register record and the Site merge confirmation (the duplicate site). A notice only: it blocks nothing and changes nothing. The existing guards (link conflicts 628, merge refusals 822) are unchanged.
- Cancel flows of other modules are not wired in this PR (listed in Excluded); the endpoint serves them.

## Reuse
`entity-related.service.ts`, `p4c.service.relatedRecords`, `entity-related.rules.regionAllows`. New code is a pure rules file (`impact.rules.ts`), a service and a controller, plus one component (`ImpactNotice`) and an optional `impact` slot in `RejectDialog`.

## Orphans
The dangling side (a link that names a record that no longer exists) is `register_link_orphans` (admin, Settings). The impact view lists live dependents only, which is what a void or merge affects.

## Tests
API: `test/impact-rules.test.ts` (pure rules). Web: `ImpactNotice.test.tsx`. The API service needs a database and is covered by CI only (not run locally).
