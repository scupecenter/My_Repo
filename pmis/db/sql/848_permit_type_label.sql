-- 0848_permit_type_label (N-029): the Permits & HSE register showed two columns both titled "Type" (the permit type field and the record type of the register).
-- The field is renamed "Permit type" so every column title is distinct. Only a title still equal to the shipped one is changed: a title an admin already edited in the
-- register columns settings is kept. The old title stays accepted as an import header (import_aliases, 0640), so a file made before still uploads. No permission, rule or data change. Mirror: db/sql/848_permit_type_label.sql (identical to this file). Idempotent.
UPDATE register_fields
SET label_en = 'Permit type', label_ar = 'نوع التصريح',
    import_aliases = (SELECT array_agg(DISTINCT a ORDER BY a) FROM unnest(import_aliases || ARRAY['Type', 'النوع']::text[]) AS a)
WHERE register_key = 'permits_hse' AND code = 'permit_type' AND label_en = 'Type' AND label_ar = 'النوع';
