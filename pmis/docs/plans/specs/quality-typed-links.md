# Quality typed source links (R-3 13a)

## Covered
- The generic `quality.linked_record` free-text slot becomes typed links per source register: optional `warehouse_record_id`, `as_built_record_id`, `incident_record_id`, `issue_record_id`, each declared in register_links (generic picker, Related records panel on both sides, orphan report, filters), enforce off until the X3 rollout step. The old slot is hidden, not deleted; recorded ids stay and it can be brought back from Settings.

## Excluded
- No new data table, no grant, no permission or role change; no backfill of old free-text ids (they stay readable in record history); no deployment.

## Connections checked
- The 0596/0888 link mechanism and its label-field conventions (warehouse doc_no/doc_date, as_built configuration, incidents incident_date/type, issues issue_no/category); all four targets exist on main; the HLC hide-don't-delete precedent for the old slot.

## Docs
- Changelog fragment `2026-12-04-quality-typed-links.md`; HANDOVER row.

## Registers adjusted
- Quality: four optional typed link fields in the Root cause section; the generic slot hidden.

## Rollout
- Migration 4113 with its byte-identical db/sql mirror, additive and idempotent. Not run locally; CI is the first run.
