# L1: auto-fill derived fields from a linked record

Additive. Migration 8020 (mirror `db/sql/8020_link_derive.sql`), contract 0.15.8020. No new table.

- What: rules `{register_key, field, from_field, to_field, enabled}` in the guarded setting `registers.link_derive` (`link_derive_json()`, `admin_save_link_derive()`), and `register_link_derive(register, field, entity)` / `GET /registers/{key}/link-derive/{field}` that returns the values to copy.
- Mechanism reused: `register_links` (the declared links), the setting pattern of 0574 (reader, guarded writer, version, reason, audit), the generic picker `RecordLinkSelect` and the register rights of `link-options`, the Settings > Registers > Links page.
- Behaviour: when a record is picked for a declared link, the form fills the fields the enabled rules name, only the ones that are still empty; the person can change them. Nothing is saved by the call.
- Overlap: #654 (automation 9) is the other direction (approval fills the linked record). Different table, different moment.
- Rights: SECURITY INVOKER for the values (view of both registers, region rule); the writer needs `admin.settings` edit for all regions. No grant, role or permission change.
- Excluded: no rule is seeded (an admin chooses which fields to copy: company type, region, order number and dates are all plain fields of the registers); derived (read-only) target fields; filling on edit of an old record without picking the link again; copying across field types.
