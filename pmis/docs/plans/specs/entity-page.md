# Entity page for any kind (LH-9, R3-24)

Problem: only a few kinds (site, company, task, snag, document, warehouse item) had a "related records" panel, and no kind had a page of its own. A register record, a person or any kind added to the entity catalogue later had no place that shows what is linked to it.

Design (no migration):
- `GET /entities/{kind}/{id}/page` for any active kind of `entity_kinds`: label, state and href (`entity_ref`), the links of the link store grouped by the kind and register of the other end, and the related groups of the foreign keys for the kinds that have them (empty otherwise).
- It calls the two readers that already exist (`LinkTypesService.ofRecord`, `EntityRelatedService.related`), so every rule is unchanged: the module view and region of the record (404 otherwise), both ends of a link readable, the module and region of each other end, and a hidden end counted in `hidden`, never described.
- Web: `/entities/:kind/:id`, a read only page with the record header, one block per group with its count and the number of open items (not approved, closed, done, completed, voided or cancelled), and links to every item.
- A new kind in the catalogue gets its page with no code.

Rollout: applies to every kind in `entity_kinds` (today: site, company, task, snag, document, warehouse item, register record, person). Not yet: buttons that open the page from each list row and drawer (the existing Related buttons keep their dialog), and overdue counts and last activity (they need a due date and an activity source per kind). Follow-ups named: the open-page button on rows and drawers, and the per-kind overdue and last-activity rules.

## Follow-up built (LH-9, migration 1196)
- Open-page button: `OpenEntityPageLink` beside every Related button (snag, document and warehouse item rows) and in the Related panel of the site, company and task pages and the task drawer, and in the register record drawer (`/entities/:kind/:id`).
- Closed states are a Setting: `entity_kinds.closed_states` (per kind), edited in Settings > Registers > Entity kinds through `admin_save_entity_kind` (reason, If-Match, audited). Defaults: task approved, na, skipped; snag closed, cancelled; every other kind approved, closed, done, completed, voided, cancelled (the set the page used before).
- Overdue and last activity per kind: `entity_kinds.due_expr` and `activity_expr` (code, alias `t`, like `label_expr`): task `due_date`, snag `target_date`; last change `updated_at` for site, task, snag, document and register record. `entity_facts(kind, ids)` (SECURITY INVOKER, so row security of the caller applies) returns open, overdue and last change; overdue = open and due before today (`cal_today()`). Each group of the page carries `open`, `overdue`, `last_activity`.
- Rollout: every link group of every kind; the related groups whose group is a kind (task, snag, document, site, company, warehouse item). Not applicable: kinds with no due date or no change time (company, warehouse item, person) show no overdue / no last change; the register group of the related panel (its ids are record rows, the link groups already cover register records). No permission change: entity_facts reads as the caller, the closed states hold state codes only.
