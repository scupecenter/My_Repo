-- Expiry radar: enable the five seeded-OFF sources and add invoices.due_date (records review 2026-12-05, gap G-C9;
-- docs/plans/2026-12-05-expiry-radar-on.md).
-- 1450 seeded contractors.contract_end, car_dispatcher.insurance_expiry/permit_expiry/inspection_date and
-- acquisition.lease_termination_notice_date with enabled:false, so expiry_radar_notify() skipped them (1450:55-57); and
-- invoices.due_date (184:45) - a payment-due date that ends a window - had no entry at all. This turns the five on and
-- adds due_date with the standard [30,14,7] leads, recipients 'matrix', no repeat, no overdue step. Every entry stays
-- editable on the Settings screen (door expiry_radar_json()/PUT, 759), so an admin can tune leads or switch a source off.
-- Mirror: apps/api/prisma/migrations/4201_expiry_radar_on/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE n_on int := 0; n_added int := 0;
BEGIN
  -- 1. Enable the five sources seeded OFF (match on register + field, whatever the entry key shape is).
  UPDATE public.settings
     SET value = jsonb_set(value, '{registers}', (
           SELECT jsonb_object_agg(en.key,
                    CASE WHEN (split_part(en.key, '#', 1), en.value ->> 'field') IN
                              (('contractors', 'contract_end'), ('car_dispatcher', 'insurance_expiry'), ('car_dispatcher', 'permit_expiry'),
                               ('car_dispatcher', 'inspection_date'), ('acquisition', 'lease_termination_notice_date'))
                         THEN jsonb_set(en.value, '{enabled}', 'true'::jsonb)
                         ELSE en.value END)
             FROM jsonb_each(value -> 'registers') en), true),
         updated_at = now()
   WHERE key = 'expiry.radar'
     AND EXISTS (SELECT 1 FROM jsonb_each(value -> 'registers') en
                  WHERE (split_part(en.key, '#', 1), en.value ->> 'field') IN
                        (('contractors', 'contract_end'), ('car_dispatcher', 'insurance_expiry'), ('car_dispatcher', 'permit_expiry'),
                         ('car_dispatcher', 'inspection_date'), ('acquisition', 'lease_termination_notice_date'))
                    AND coalesce((en.value ->> 'enabled')::boolean, false) = false);
  GET DIAGNOSTICS n_on = ROW_COUNT;

  -- 2. Add invoices.due_date [30,14,7], same guarded shape as 1450.
  IF EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = 'invoices' AND f.code = 'due_date' AND f.is_active AND f.field_type = 'date')
     AND EXISTS (SELECT 1 FROM public.settings WHERE key = 'expiry.radar')
     AND NOT EXISTS (SELECT 1 FROM public.settings st, jsonb_each(st.value -> 'registers') en
                      WHERE st.key = 'expiry.radar' AND split_part(en.key, '#', 1) = 'invoices' AND en.value ->> 'field' = 'due_date') THEN
    UPDATE public.settings
       SET value = jsonb_set(value, ARRAY['registers', CASE WHEN value -> 'registers' ? 'invoices' THEN 'invoices#due_date' ELSE 'invoices' END],
                             jsonb_build_object('field', 'due_date', 'lead_days', jsonb_build_array(30, 14, 7), 'enabled', true,
                                                'recipients', 'matrix', 'repeat_days', 0, 'overdue_days', 0), true),
           updated_at = now()
     WHERE key = 'expiry.radar';
    n_added := 1;
  END IF;

  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('expiry_radar_sources_enabled', 'settings', NULL, jsonb_build_object('switched_on', n_on, 'due_date_added', n_added),
          'G-C9: the five seeded-OFF radar sources are on; invoices.due_date joins the radar [30,14,7]. All editable in Settings.');
END $$;
