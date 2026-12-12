# Plan: the data upload resolves a link by the record number

Spec: `docs/plans/specs/import-link-resolve-number.md`. Links review gap 19. Migration 4330, no contract change.

1. Migration 4330 (db/sql + prisma mirror, byte identical): `imp_link_number_fields`, `imp_link_resolve_data`, `imp_link_resolve_errors`, definer ownership and EXECUTE grants by convention; `imp_stage_register_row` patched in place (asserted, idempotent, anchored on the 0642 link-check line).
2. No API change (the staging is a database door; no endpoint or schema changes, so the contract is untouched).
3. No web change: unmatched and ambiguous numbers appear in the existing upload error report on their column.
4. Pure API test `import-link-resolve.test.ts` (no database in this environment).
5. Docs: spec, this plan, `docs/customer/import-link-resolve-number.md`, handover line, Arabic changelog fragment.

Reuse: the link declarations (`register_links`, 0408-0410), the picker scope (`register_link_options`, `register_link_filter_ok`, `wf_actor_regions`), the 0642 error report (`imp_cell_err`).
