# Photo checkpoints that block a submit (N-100)

Extends the one existing switch `photo_rules.blocks_send` (0.15.875, set in Settings > Documents > Document types, off by default) from the send step into the submit check itself. No second key: the earlier draft of this work carried a separate `photo_rules.blocking` (old #781, closed unmerged); that duplicate switch is dropped, only the DB-level enforcement is kept and reworked onto `blocks_send`.

## Spec

- A photo document type can set `photo_rules.blocks_send` (boolean, default off) in Settings > Documents > Document types ("Block sending until the photos are complete"). It is off for every existing type, so nothing changes until an admin turns it on.
- The send step already refuses a below-minimum task (0.15.875). With this change, when the switch is on, the type is mandatory and `min_count` is set: a slot with fewer current (not superseded, not withdrawn) image files than `min_count` also counts as missing in the list of slots a task needs before it can be submitted (`wf_missing_slots`). The existing "documents missing" refusal, its message and the historical-load waiver apply unchanged.
- Only image files count toward the minimum.

## Build notes

- Migration `0847_photo_checkpoint_blocking` adds the internal read-only function `doc_photo_block_unmet(uuid)` (SECURITY DEFINER, owned by `pmis_definer`, EXECUTE revoked from PUBLIC) and patches the stored text of `wf_missing_slots(uuid)` and `hw_missing_codes(uuid)` in place, idempotently: the slot branch marker is extended with `OR public.doc_photo_block_unmet(s.id)`, and the migration raises if the marker is absent, so it never rebuilds a function from an old base. One audit row `photo_checkpoint_blocking_applied`.
- Mirror `db/sql/847_photo_checkpoint_blocking.sql` is kept byte-identical.
- No table, no grant, no role, no permission change; nothing is added to the data reset plan.
- No API or web change: the existing `blocks_send` zod key, checkbox (`doc-blocks-send`) and strings already ship on main.
- Contract: openapi.yaml Versions line 0.15.847 (no `PhotoRules` change).
- Test: `apps/api/test/photo-checkpoint-blocking.test.ts` checks the migration patches a live anchor and is idempotent, additive and mirrored byte for byte.
- Ops note: `docs/ops/data-quality.md`, section "Photo checkpoints that block a submit (N-100)".
