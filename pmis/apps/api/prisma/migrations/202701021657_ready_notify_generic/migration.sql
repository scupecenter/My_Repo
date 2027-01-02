-- Generic "ready" notice (full-automation review 2026-12-05, gap G10; docs/plans/2026-12-05-ready-notify-generic.md).
-- Until now only one hard-coded rule told the next register's entry holders that work is waiting: an approved Procurement record of scope HLC tells the HLC holders (0174,
-- folded into p4b_contractors_on_approved by 1369). Every other approval sent no signal, and the invoices, meetings and contract_boq registers got no derived
-- procurement values. This migration makes the rule a Settings table and adds the proposals, without any new trigger, table, grant, role or permission.
--   1. Setting registers.ready_notify: {version, rules: [{key, enabled, source_register, when: {field, equals} or null, target_register, message_key}]}. Seeded with the
--      HLC rule ENABLED (so the behaviour is unchanged) and the proposals for warehouse, quality, dismantle and issues DISABLED (the owner switches them on).
--   2. ready_notify_json() reader; admin_save_ready_notify(config, reason, version) writer (admin.settings edit, reason, If-Match, validated, audited), as derive.rules.
--   3. reg_ready_notify_apply(record id): for each enabled rule whose source register and condition match the approved record, the entry holders of the target
--      register (Matrix, reg_entry_holders) in the record's region get a register_assigned notice, linked to the approved record. Guards kept from 0174: seeding, a
--      historical direct approval, a known site, and never the approving person. A target register that holds one record per site is skipped when the site already has a
--      current record there (nothing waits); a register that holds many records per site has no such test (a second record is still new work).
--   4. p4b_contractors_on_approved() (the trigger function that already carried the HLC notice) is patched in place: its procurement block now calls the generic
--      function for any register other than contractors, and the WHEN of z_p4b_contractors_on_approved is widened from two register keys to every approval (the function
--      returns at once when no rule matches). The trigger count stays the same (budget 49).
--   5. Write-time fill for invoices, meetings and contract_boq: three families of derive rules (derive.rules, 0363) PROPOSED and DISABLED: the order PR and PO numbers of
--      the linked procurement record for invoices, and the procurement contractor for invoices, meetings and contract_boq. They show the value, they store nothing, and
--      nothing changes until an administrator switches them on.
-- Mirror: apps/api/prisma/migrations/202701021657_ready_notify_generic/migration.sql (byte-identical). SAFE TO REPEAT.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
SELECT 'registers.ready_notify',
       jsonb_build_object('version', 0, 'rules',
         jsonb_build_array(jsonb_build_object('key', 'procurement_hlc_ready', 'enabled', true, 'source_register', 'procurement', 'when', jsonb_build_object('field', 'scope', 'equals', 'HLC'), 'target_register', 'hlc', 'message_key', 'hlc_ready'))
         || coalesce((SELECT jsonb_agg(jsonb_build_object('key', 'procurement_' || d.register_key || '_ready', 'enabled', false, 'source_register', 'procurement', 'when', NULL, 'target_register', d.register_key, 'message_key', 'generic') ORDER BY d.register_key)
                        FROM register_definitions d WHERE d.register_key IN ('warehouse', 'quality', 'dismantle', 'issues')), '[]'::jsonb)),
       'Who is told when a record is approved and the next register can start: source register, optional condition, target register (see migration 4216).',
       now()
WHERE EXISTS (SELECT 1 FROM register_definitions WHERE register_key = 'procurement') AND EXISTS (SELECT 1 FROM register_definitions WHERE register_key = 'hlc')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION ready_notify_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'rules', coalesce((SELECT s.value -> 'rules' FROM public.settings s WHERE s.key = 'registers.ready_notify'), '[]'::jsonb),
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'registers.ready_notify'), 0),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'registers.ready_notify'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'registers.ready_notify'),
    'registers', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar,
                    'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar) ORDER BY f.sort_order), '[]'::jsonb)
                               FROM public.register_fields f WHERE f.register_key = d.register_key AND f.is_active)) ORDER BY d.register_key), '[]'::jsonb)
                  FROM public.register_definitions d))
$$;

CREATE OR REPLACE FUNCTION admin_save_ready_notify(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; r jsonb; i int := 0; keys text[] := ARRAY[]::text[]; kk text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'registers.ready_notify' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'registers.ready_notify';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' OR jsonb_typeof(p_config -> 'rules') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with the list of rules.')));
  END IF;
  IF jsonb_array_length(p_config -> 'rules') > 40 THEN errs := errs || public.reg_err_item('/rules', 'too_many', 'At most 40 rules.'); END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_config -> 'rules') LOOP
    IF jsonb_typeof(r) <> 'object' THEN errs := errs || public.reg_err_item('/rules/' || i, 'invalid', 'A rule is an object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(r) LOOP
        IF kk NOT IN ('key', 'enabled', 'source_register', 'when', 'target_register', 'message_key') THEN errs := errs || public.reg_err_item('/rules/' || i || '/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF coalesce(r ->> 'key', '') !~ '^[a-z][a-z0-9_]{0,59}$' THEN errs := errs || public.reg_err_item('/rules/' || i || '/key', 'invalid', 'A lower-case code.');
      ELSIF (r ->> 'key') = ANY (keys) THEN errs := errs || public.reg_err_item('/rules/' || i || '/key', 'duplicate', 'Rule keys are unique.');
      ELSE keys := keys || (r ->> 'key'); END IF;
      IF jsonb_typeof(r -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/rules/' || i || '/enabled', 'required', 'true or false.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'source_register') THEN errs := errs || public.reg_err_item('/rules/' || i || '/source_register', 'unknown_register', 'Not a register.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'target_register') THEN errs := errs || public.reg_err_item('/rules/' || i || '/target_register', 'unknown_register', 'Not a register.');
      ELSIF r ->> 'source_register' = r ->> 'target_register' THEN errs := errs || public.reg_err_item('/rules/' || i || '/target_register', 'same_register', 'The next register is ANOTHER register.'); END IF;
      IF coalesce(r ->> 'message_key', '') NOT IN ('hlc_ready', 'generic') THEN errs := errs || public.reg_err_item('/rules/' || i || '/message_key', 'invalid', 'hlc_ready or generic.'); END IF;
      IF r ? 'when' AND jsonb_typeof(r -> 'when') <> 'null' THEN
        IF jsonb_typeof(r -> 'when') <> 'object' OR jsonb_typeof(r -> 'when' -> 'field') IS DISTINCT FROM 'string' OR jsonb_typeof(r -> 'when' -> 'equals') IS DISTINCT FROM 'string'
           OR EXISTS (SELECT 1 FROM jsonb_object_keys(r -> 'when') k WHERE k NOT IN ('field', 'equals')) THEN
          errs := errs || public.reg_err_item('/rules/' || i || '/when', 'invalid', 'null, or an object with field and equals.');
        ELSIF length(r -> 'when' ->> 'equals') > 100 THEN errs := errs || public.reg_err_item('/rules/' || i || '/when/equals', 'too_long', 'At most 100 characters.');
        ELSIF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = r ->> 'source_register' AND f.code = r -> 'when' ->> 'field' AND f.is_active) THEN
          errs := errs || public.reg_err_item('/rules/' || i || '/when/field', 'unknown_field', 'A field of the source register.');
        END IF;
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  before := public.ready_notify_json() - 'registers' - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('registers.ready_notify', jsonb_build_object('rules', p_config -> 'rules', 'version', v + 1),
          'Who is told when a record is approved and the next register can start: source register, optional condition, target register (see migration 4216).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.ready_notify_json();
  PERFORM public.log_audit_write('ready_notify_update', 'setting', 'registers.ready_notify', before, after - 'registers' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION reg_ready_notify_apply(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  n public.register_records%ROWTYPE; cfg jsonb; rule jsonb; h record; actor uuid := public.app_actor(); multi boolean; sname text; tname text; title text;
BEGIN
  SELECT * INTO n FROM public.register_records WHERE id = p_id;
  IF NOT FOUND OR public.app_is_seeding() OR n.historical_direct_approved OR n.site_id IS NULL THEN RETURN; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'registers.ready_notify';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rules') <> 'array' THEN RETURN; END IF;
  FOR rule IN SELECT * FROM jsonb_array_elements(cfg -> 'rules') LOOP
    IF coalesce((rule ->> 'enabled')::boolean, false) IS NOT TRUE OR rule ->> 'source_register' <> n.register_key THEN CONTINUE; END IF;
    IF jsonb_typeof(rule -> 'when') = 'object' AND n.data ->> (rule -> 'when' ->> 'field') IS DISTINCT FROM rule -> 'when' ->> 'equals' THEN CONTINUE; END IF;
    SELECT d.multiple_per_site, d.name_en INTO multi, tname FROM public.register_definitions d WHERE d.register_key = rule ->> 'target_register';
    IF NOT FOUND THEN CONTINUE; END IF;
    IF NOT multi AND EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = rule ->> 'target_register' AND x.site_id = n.site_id AND x.is_current AND x.state <> 'voided') THEN CONTINUE; END IF;
    IF rule ->> 'message_key' = 'hlc_ready' THEN title := 'Procurement approved: HLC execution data can be entered';
    ELSE
      SELECT d.name_en INTO sname FROM public.register_definitions d WHERE d.register_key = n.register_key;
      title := 'Approved: ' || coalesce(sname, n.register_key) || '. ' || tname || ' data can be entered';
    END IF;
    FOR h IN SELECT e.user_id FROM public.reg_entry_holders(rule ->> 'target_register', n.region_id) e LOOP
      IF actor IS NULL OR h.user_id <> actor THEN
        PERFORM public.reg_notify(h.user_id, 'register_assigned', title, public.reg_label(n.id), n.id);
      END IF;
    END LOOP;
  END LOOP;
END $$;

DO $$
DECLARE f text; def text; s int; e int; marker text := E'  IF NEW.register_key = ''procurement'' THEN\n'; endm text := E'    RETURN NULL;\n  END IF;\n';
BEGIN
  FOREACH f IN ARRAY ARRAY['ready_notify_json()', 'admin_save_ready_notify(jsonb,text,integer)', 'reg_ready_notify_apply(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF f <> 'reg_ready_notify_apply(uuid)' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
  END LOOP;

  def := pg_get_functiondef('public.p4b_contractors_on_approved()'::regprocedure);
  IF position('reg_ready_notify_apply' IN def) = 0 THEN
    s := position(marker IN def);
    IF s = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved() has no procurement block to patch'; END IF;
    e := position(endm IN substr(def, s));
    IF e = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved() procurement block has no end to patch'; END IF;
    EXECUTE left(def, s - 1)
      || E'  IF NEW.register_key IS DISTINCT FROM ''contractors'' THEN\n'
      || E'    PERFORM public.reg_ready_notify_apply(NEW.id);\n'
      || E'    RETURN NULL;\n'
      || E'  END IF;\n'
      || substr(def, s + e - 1 + length(endm));
  END IF;
  DROP TRIGGER IF EXISTS z_p4b_contractors_on_approved ON public.register_records;
  CREATE TRIGGER z_p4b_contractors_on_approved AFTER UPDATE OF state ON public.register_records FOR EACH ROW
    WHEN (NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved') EXECUTE FUNCTION p4b_contractors_on_approved();
END $$;

-- 5. proposed, disabled derive rules (show mode, nothing stored)
UPDATE settings s SET value = jsonb_set(s.value, '{rules}', (s.value -> 'rules') || p.add)
FROM (SELECT coalesce(jsonb_agg(x.r), '[]'::jsonb) AS add FROM (VALUES
  ('invoices_procurement_pr_no',        jsonb_build_object('key', 'invoices_procurement_pr_no', 'enabled', false, 'target_register', 'invoices', 'output', 'procurement_pr_no', 'source_register', 'procurement', 'source', 'pr_no', 'link_field', 'procurement_record_id', 'site_fallback', false)),
  ('invoices_procurement_po_wo_no',     jsonb_build_object('key', 'invoices_procurement_po_wo_no', 'enabled', false, 'target_register', 'invoices', 'output', 'procurement_po_wo_no', 'source_register', 'procurement', 'source', 'po_wo_no', 'link_field', 'procurement_record_id', 'site_fallback', false)),
  ('invoices_procurement_contractor',   jsonb_build_object('key', 'invoices_procurement_contractor', 'enabled', false, 'target_register', 'invoices', 'output', 'procurement_contractor', 'source_register', 'procurement', 'source', 'external_party', 'link_field', 'procurement_record_id', 'site_fallback', false)),
  ('meetings_procurement_contractor',   jsonb_build_object('key', 'meetings_procurement_contractor', 'enabled', false, 'target_register', 'meetings', 'output', 'procurement_contractor', 'source_register', 'procurement', 'source', 'external_party', 'link_field', 'procurement_record_id', 'site_fallback', false)),
  ('contract_boq_procurement_contractor', jsonb_build_object('key', 'contract_boq_procurement_contractor', 'enabled', false, 'target_register', 'contract_boq', 'output', 'procurement_contractor', 'source_register', 'procurement', 'source', 'external_party', 'link_field', 'procurement_record_id', 'site_fallback', false))
) AS x(k, r)
WHERE EXISTS (SELECT 1 FROM settings q WHERE q.key = 'derive.rules' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(q.value -> 'rules') e WHERE e ->> 'key' = x.k))) p
WHERE s.key = 'derive.rules' AND p.add <> '[]'::jsonb;

-- the setting changes only through admin_save_ready_notify (audited): the generic settings door refuses it (guarded key, as for the other registers.* settings)
DROP TRIGGER IF EXISTS b_settings_ready_notify ON settings;
DROP TRIGGER IF EXISTS b_settings_ready_notify_update ON settings;
DROP TRIGGER IF EXISTS b_settings_ready_notify_delete ON settings;
CREATE TRIGGER b_settings_ready_notify BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'registers.ready_notify') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ready_notify_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.ready_notify' OR NEW.key = 'registers.ready_notify') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ready_notify_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.ready_notify') EXECUTE FUNCTION settings_guarded_keys();
