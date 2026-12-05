-- 4105 (R-3 8a): the contractor's insurance expiry date, plus an expiry-radar entry for it (off by default).
-- Liability/workmen insurance expiry is standard contractor prequalification practice; only the safety
-- certificate expiry was tracked before. Additive and idempotent. No new table, no grant, no permission
-- or role change; the radar entry ships disabled like every radar source.
-- Mirror: db/sql/4105_contractors_insurance_expiry.sql is kept identical to
-- prisma/migrations/4105_contractors_insurance_expiry/migration.sql.

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.register_key, v.code, v.label_en, v.label_ar, v.field_type, v.required, v.is_actual, v.derived, v.options, v.in_list, v.section, v.sort_order, v.list_catalogue
  FROM (VALUES
    ('contractors', 'insurance_expiry', 'Insurance expiry', 'انتهاء التأمين', 'date', false, false, false, NULL::jsonb, false, 'Contract', 55, NULL)
  ) AS v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
 WHERE NOT EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.code);

-- Expiry-radar entry (1450 pattern): added only when the field exists and no entry names it yet; enabled: false.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = 'contractors' AND f.code = 'insurance_expiry' AND f.is_active AND f.field_type = 'date')
     AND EXISTS (SELECT 1 FROM public.settings WHERE key = 'expiry.radar')
     AND NOT EXISTS (SELECT 1 FROM public.settings st, jsonb_each(st.value -> 'registers') en WHERE st.key = 'expiry.radar' AND split_part(en.key, '#', 1) = 'contractors' AND en.value ->> 'field' = 'insurance_expiry') THEN
    UPDATE public.settings SET value = jsonb_set(value, ARRAY['registers', CASE WHEN value -> 'registers' ? 'contractors' THEN 'contractors#insurance_expiry' ELSE 'contractors' END], jsonb_build_object('field', 'insurance_expiry', 'lead_days', jsonb_build_array(30, 14, 7), 'enabled', false, 'recipients', 'matrix', 'repeat_days', 0, 'overdue_days', 0), true)
     WHERE key = 'expiry.radar';
  END IF;
END $$;
