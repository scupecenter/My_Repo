# Plan: the export writes the label of a linked record next to the id

Spec: `docs/plans/specs/export-link-labels.md`. Links review gap 21. Migration 4331, no contract change.

1. Migration 4331 (db/sql + prisma mirror, byte identical): `export_link_defs`, `export_link_label_map` (SECURITY INVOKER, the 0650 pattern), definer ownership and EXECUTE grants by convention.
2. `master-layout.ts`: `link_label` column source + pure `withLinkLabelColumns`.
3. `master-export.service.ts` `registerSheet`: expand columns once per sheet, resolve labels per page (one query per link column), write them. No endpoint change, so the contract is untouched.
4. Pure API test `export-link-labels.test.ts` (no database in this environment).
5. Docs: spec, this plan, `docs/customer/export-link-labels.md`, handover line, Arabic changelog fragment.

Reuse: the link declarations (`register_links`), `register_link_label`, `register_link_def`, the 0650 visibility pattern, the existing "extra column is ignored" note of the import.
