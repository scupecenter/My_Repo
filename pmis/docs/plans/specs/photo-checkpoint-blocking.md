# Photo checkpoints that block a submit (N-100)

Re-land of the closed-unmerged #781. The code is the old branch's code with main merged in; migration number 0847 is kept (free on main). Distinct from the merged `blocks_send` (0.15.875), which blocks the send step: this one makes a below-minimum photo slot count as missing in the submit check itself.

## Spec

- A photo document type can set the optional `photo_rules.blocking` (boolean, default off) in Settings > Documents > Document types ("Block submit below the minimum photos"). It is off for every existing type, so nothing changes until an admin turns it on.
- When it is on, the type is mandatory and `min_count` is set: a slot with fewer current (not superseded, not withdrawn) image files than `min_count` counts as missing in the list of slots a task needs before it can be submitted (`wf_missing_slots`). The existing "documents missing" refusal, its message and the historical-load waiver apply unchanged.
- Only image files count toward the minimum.

## Build notes

- Migration `0847_photo_checkpoint_blocking` adds the internal read-only function `doc_photo_block_unmet(uuid)` (SECURITY DEFINER, owned by `pmis_definer`, EXECUTE revoked from PUBLIC) and patches the stored text of `wf_missing_slots(uuid)` and `hw_missing_codes(uuid)` in place, idempotently: the slot branch marker is extended with `OR public.doc_photo_block_unmet(s.id)`, and the migration raises if the marker is absent, so it never rebuilds a function from an old base. One audit row `photo_checkpoint_blocking_applied`.
- Mirror `db/sql/847_photo_checkpoint_blocking.sql` is kept byte-identical.
- No table, no grant, no role, no permission change; nothing is added to the data reset plan.
- API: `DocumentTypeInput.photo_rules` gains the optional `blocking` boolean (library.service). Web: the checkbox on the document-type form (data-testid `doc-photo-blocking`), EN/AR string `docs.lib.photo_blocking`.
- Contract: openapi.yaml Versions line 0.15.847; `PhotoRules.blocking`.
- Test: `apps/api/test/photo-checkpoint-blocking.test.ts` checks the migration patches a live anchor and is idempotent, additive and mirrored byte for byte.
- Ops note: `docs/ops/data-quality.md`, section "Photo checkpoints that block a submit (N-100)".
