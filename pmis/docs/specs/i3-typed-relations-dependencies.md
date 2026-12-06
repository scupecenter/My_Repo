# I-3 Typed relations, sub-records and dependency scheduling: scope and staged plan (2026-12-05)

Status: spec only (docs PR). Source: registers best-practice review 2026-12-05, gap I-3. No code or data change in this PR.

## 1. The gap
Jira, Asana, ClickUp and Monday let one item block, duplicate or depend on another, hold sub-items, and shift dates when a predecessor moves. Here:
- Links between registers are declared fields (`register_links`, 0409): one field holds the id of one record of another register. They have no type (blocks, duplicates, relates), no direction beyond the field, and no many-to-many except the optical-fiber table link.
- Task dependencies exist only between task definitions (`task_predecessors`, 006, with a cycle check). Records have none.
- A record has no sub-records. Dates do not move when a predecessor moves; the SLA clock and the delay suggestion (A6) read approved dates only.

## 2. Principles
Additive migrations only. A relation never changes a record by itself: it informs (a warning, a chip, a list) and proposes (a date-shift proposal a holder accepts), like `link_triggers`. No grant, role or RLS widening: a relation row is visible only when both ends are visible to the caller. Everything Settings-switchable with EN/AR labels, versioned and audited, seeded off where the owner has not confirmed.

## 3. Scope and stages (migrations from 4207 in 4200-4249, scanned free before each push)
- Stage 1, typed record relations: table `record_relations(from_entity, to_entity, relation_type, created_by, created_at)`, types `blocks`, `duplicates`, `relates` (list in the list catalogue, so the owner can add types). Writer with the same right as editing the from record, no cycles for `blocks`, no self link. A "Relations" panel next to Related records, both directions shown ("blocked by"). Warning `blocked_by_open` on submit of a record whose blocker is not approved (never blocking, switchable). Contract, API, web, tests.
- Stage 2, sub-records: a record may have a parent entity of the same register (`parent_entity`, one level only at first). Parent shows a roll-up of child states; approving a parent warns while children are open. Optional per register (`register_definitions.rules.sub_records`), off by default.
- Stage 3, dependency scheduling: for a `blocks` relation with date fields declared on both ends (finish of the blocker, start of the blocked), a daily job writes a date-shift PROPOSAL (like `link_trigger_proposals`) when the blocker's date moves past the blocked record's date. A holder accepts it by making a new version. Critical path view (read only) over the open chain of a site. No automatic shift.

## 4. Decisions for the owner (picks given)
1. Relation types: blocks, duplicates, relates to start (pick); more through the list catalogue.
2. Sub-records one level deep, off by default (pick).
3. Date shifts stay proposals, never written (pick, same as link triggers).
4. Same-site only for relations at first (pick), lifted later by a setting.

## 5. Risks
Overlap with the automation recipes work (I-1, #3061): stage 3 should write its proposals through the same proposal log rather than a new one. Cross-register visibility: the relation list must apply the module view right and region of both ends. Existing `register_links` stay untouched; `record_related()` unions the new relations in, as it did for declared links.

## 6. Update 2026-12-05 (stage 2 and stage 3 rulings)
- Stage 2 (sub-records) is not built. Sub-items under a register record already exist in #586 (Sub-tasks tab in the record drawer, parent = the logical record by entity_id, roll-up of done and progress) and #1824 (records linked by configured link types count as checklist sub-items). Reuse, never duplicate. The only delta from this spec: a reviewer warning when a parent record is approved while its sub-tasks are still open. Do it as a small wrap of the reviewer warnings (same pattern as `blocked_by_open`, 4208) after #586 lands.
- Stage 1 and 1b shipped in #3073: the relation types are a Settings catalogue (`registers.relation_types`), and the `blocked_by_open` warning is in 4208.
- Stage 3 writes its proposals to a sibling table `relation_shift_proposals` (same shape as `link_trigger_proposals`, which needs a trigger id and so cannot hold them). #3061 has no proposal log.
