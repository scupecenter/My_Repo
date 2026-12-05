# ML-02: an auto snag links back to its source record

Source: deep review area 5 (opportunities), row ML-02.

## Problem
The alert rule `result_failed` with `auto_snag` raises a QC snag for a failing register record (migration 1368, `alert_auto_snag`). The snag does not say which record it came from.

## Decision
The review proposed setting `snags.register_entity_id`. That column is the managed Quality link: it is unique (`snags_register_entity_key`), `qc_link_from_record` and the approve/void trigger of migration 055 update or cancel the snag through it, the snag edit is disabled while it is set, and the snag read names the register `quality`. An auto snag from another register would collide with it or be rewritten by the Quality flow. So the link is separate (safest option, owner rule).

## Design
- Migration 6201: `snags.source_register_key`, `snags.source_entity_id` (both set or both null, check `snags_source_pair`; partial index on the entity). `alert_auto_snag` is redefined in place from its stored definition (owner and grants kept) and stores `rec.register_key` and `rec.entity_id`.
- API: `Snag.source_record {register_key, entity_id, record_id, record_code}` (null when none). Contract 0.15.6201.
- Web: the snag row on the site page shows a chip that links to `/registers/<key>?record=<entity_id>`.
- No right, role, grant or permission change. Old auto snags stay without a source (it was never stored).

## Plan and tests
1. Migration plus byte-identical Prisma copy. 2. API read. 3. Contract and generated types. 4. Chip and en/ar text. 5. Test: `alert-rules.test.ts` checks the new link and that `register_entity_id` stays empty.
