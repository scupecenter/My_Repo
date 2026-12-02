# Plan: Settings > Register links edits the label fields and the record type

Spec: `docs/plans/specs/register-link-labels-admin.md`. Links review gap 35. Migration 4332, contract 0.15.4332.

1. Migration 4332 (db/sql + prisma mirror, byte identical): `register_link_label_fields_ok`, `register_link_catalogue` and `admin_register_link_catalogue_save` replaced whole (this feature's own functions of 0713); definer ownership and EXECUTE grants by convention.
2. API `register-links.service.ts`: the PUT body schema gains `target_record_type` (nullable) and `label_fields` (1-6 strings).
3. Contract: `RegisterLinkEntry` gains `label_fields`, `target_record_type` writable, Versions-list line; `schema.d.ts` regenerated.
4. Web `RegisterLinksPanel`: label column, per-row "Labels" dialog (record type + label fields), the same two inputs on the add dialog; EN + AR keys; mocks (`handlers.registerLinks.ts`) follow the door; tests.
5. Pure API test `register-link-labels-admin.test.ts` (no database in this environment).
6. Docs: spec, this plan, `docs/customer/register-link-labels.md`, handover line, Arabic changelog fragment.

Reuse: the 0713 catalogue and save, the 0409 label syntax and `register_link_label`, the record types of `register_definitions`.
