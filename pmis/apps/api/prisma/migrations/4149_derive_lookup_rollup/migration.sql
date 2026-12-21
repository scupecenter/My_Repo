-- Derive rules: lookups from any register and rollups across links (records review 2026-12-05, gaps I-2, G-B18, G-B19;
-- docs/plans/2026-12-05-derive-lookup-rollup.md).
--
-- The derive engine (0363) was already generic on source_register, but every seeded rule read from procurement (G-B19) and five registers
-- holding a procurement link had no rule (G-B18). Rollups (I-2) are new: a rule with direction=reverse + aggregate count/sum/min/max
-- aggregates the source-register records that name the target record in a link field of the SOURCE register (mirror = the existing
-- forward link_field lookup). Computed on read, never stored; the same narrow disclosure and derive_disclosed audit as 0363.
-- Mirror: apps/api/prisma/migrations/4149_derive_lookup_rollup/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION derive_values(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; rule jsonb; rec record; src record; val jsonb; res jsonb := '{}'::jsonb; used text[] := ARRAY[]::text[]; k text; actor uuid := public.app_actor();
  n numeric; c bigint;
BEGIN
  IF p_ids IS NULL OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN res; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'derive.rules';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rules') <> 'array' THEN RETURN res; END IF;
  FOR rec IN
    SELECT r.id, r.entity_id, r.register_key, r.site_id, r.data FROM public.register_records r
    WHERE r.id = ANY (p_ids) AND public.app_region_read(r.is_global, r.region_id)
  LOOP
    FOR rule IN SELECT * FROM jsonb_array_elements(cfg -> 'rules') LOOP
      IF coalesce((rule ->> 'enabled')::boolean, true) IS NOT TRUE OR rule ->> 'target_register' <> rec.register_key THEN CONTINUE; END IF;
      val := NULL; src := NULL;
      IF coalesce(rule ->> 'direction', 'forward') = 'reverse' THEN
        -- rollup: aggregate the source records that name this record in a link field of the SOURCE register
        IF coalesce(rule ->> 'link_field', '') = '' OR coalesce(rule ->> 'aggregate', '') = '' THEN CONTINUE; END IF;
        IF rule ->> 'aggregate' = 'count' THEN
          SELECT count(*) INTO c FROM public.register_records s
           WHERE s.register_key = rule ->> 'source_register' AND s.is_current AND s.state <> 'voided'
             AND (s.data ->> (rule ->> 'link_field') = rec.entity_id::text OR s.data ->> (rule ->> 'link_field') = rec.id::text);
          val := to_jsonb(c);
        ELSE
          EXECUTE format($q$SELECT %s((s.data ->> %L)::numeric) FROM public.register_records s
             WHERE s.register_key = %L AND s.is_current AND s.state <> 'voided'
               AND (s.data ->> %L = $1 OR s.data ->> %L = $2)
               AND (s.data ->> %L) ~ '^-?[0-9]+(\.[0-9]+)?$'$q$,
                 CASE rule ->> 'aggregate' WHEN 'sum' THEN 'sum' WHEN 'min' THEN 'min' WHEN 'max' ELSE 'max' END,
                 rule ->> 'source', rule ->> 'source_register', rule ->> 'link_field', rule ->> 'link_field', rule ->> 'source')
            INTO n USING rec.entity_id::text, rec.id::text;
          IF n IS NOT NULL THEN val := to_jsonb(n); END IF;
        END IF;
      ELSIF rule ->> 'source' = 'external_party' THEN
        SELECT s.id, p.id AS pid, p.name, p.type::text AS ptype INTO src
          FROM public.register_records s JOIN public.external_parties p ON p.id = s.external_party_id
          WHERE s.register_key = rule ->> 'source_register' AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
            AND ((coalesce(rule ->> 'link_field', '') <> '' AND (rec.data ->> (rule ->> 'link_field')) ~ '^[0-9a-f-]{36}$' AND (s.id::text = rec.data ->> (rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (rule ->> 'link_field')))
                 OR ((coalesce(rule ->> 'link_field', '') = '' OR coalesce((rule ->> 'site_fallback')::boolean, false)) AND rec.site_id IS NOT NULL AND s.site_id = rec.site_id))
          ORDER BY (coalesce(rule ->> 'link_field', '') <> '' AND (s.id::text = rec.data ->> (rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (rule ->> 'link_field'))) DESC, s.approved_at DESC NULLS LAST, s.id LIMIT 1;
        IF src.id IS NOT NULL THEN val := jsonb_build_object('id', src.pid::text, 'name', src.name, 'type', src.ptype); END IF;
      ELSE
        SELECT s.id, s.data -> (rule ->> 'source') AS v INTO src
          FROM public.register_records s
          WHERE s.register_key = rule ->> 'source_register' AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
            AND coalesce(s.data ->> (rule ->> 'source'), '') <> ''
            AND ((coalesce(rule ->> 'link_field', '') <> '' AND (rec.data ->> (rule ->> 'link_field')) ~ '^[0-9a-f-]{36}$' AND (s.id::text = rec.data ->> (rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (rule ->> 'link_field')))
                 OR ((coalesce(rule ->> 'link_field', '') = '' OR coalesce((rule ->> 'site_fallback')::boolean, false)) AND rec.site_id IS NOT NULL AND s.site_id = rec.site_id))
          ORDER BY (coalesce(rule ->> 'link_field', '') <> '' AND (s.id::text = rec.data ->> (rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (rule ->> 'link_field'))) DESC, s.approved_at DESC NULLS LAST, s.id LIMIT 1;
        IF src.id IS NOT NULL THEN val := src.v; END IF;
      END IF;
      IF val IS NOT NULL THEN
        res := jsonb_set(res, ARRAY[rec.id::text], coalesce(res -> rec.id::text, '{}'::jsonb) || jsonb_build_object(rule ->> 'output', val), true);
        IF NOT (rule ->> 'key') = ANY (used) THEN used := used || (rule ->> 'key'); END IF;
      END IF;
    END LOOP;
  END LOOP;
  -- audit: a person reading a value taken from another register is logged once per rule per 10 minutes (lists do not flood the log)
  IF actor IS NOT NULL THEN
    FOREACH k IN ARRAY used LOOP
      IF NOT EXISTS (SELECT 1 FROM public.audit_log a WHERE a.action = 'derive_disclosed' AND a.entity_id = k AND a.actor_id = actor AND a.at > now() - interval '10 minutes') THEN
        PERFORM public.log_audit_write('derive_disclosed', 'setting', k, NULL,
          jsonb_build_object('rule', k, 'records_read', (SELECT count(*) FROM jsonb_object_keys(res))), 'derive value shown from another register');
      END IF;
    END LOOP;
  END IF;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION admin_save_derive_rules(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; r jsonb; i int := 0; keys text[] := ARRAY[]::text[]; outs text[] := ARRAY[]::text[]; kk text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'derive.rules' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'derive.rules';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' OR jsonb_typeof(p_config -> 'rules') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with the list of rules.')));
  END IF;
  IF jsonb_array_length(p_config -> 'rules') > 60 THEN errs := errs || public.reg_err_item('/rules', 'too_many', 'At most 60 rules.'); END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_config -> 'rules') LOOP
    IF jsonb_typeof(r) <> 'object' THEN errs := errs || public.reg_err_item('/rules/' || i, 'invalid', 'A rule is an object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(r) LOOP
        IF kk NOT IN ('key', 'enabled', 'target_register', 'output', 'source_register', 'source', 'link_field', 'site_fallback', 'direction', 'aggregate') THEN errs := errs || public.reg_err_item('/rules/' || i || '/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF coalesce(r ->> 'key', '') !~ '^[a-z][a-z0-9_]{0,59}$' THEN errs := errs || public.reg_err_item('/rules/' || i || '/key', 'invalid', 'A lower-case code.');
      ELSIF (r ->> 'key') = ANY (keys) THEN errs := errs || public.reg_err_item('/rules/' || i || '/key', 'duplicate', 'Rule keys are unique.');
      ELSE keys := keys || (r ->> 'key'); END IF;
      IF jsonb_typeof(r -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/rules/' || i || '/enabled', 'required', 'true or false.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'target_register') THEN errs := errs || public.reg_err_item('/rules/' || i || '/target_register', 'unknown_register', 'Not a register.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'source_register') THEN errs := errs || public.reg_err_item('/rules/' || i || '/source_register', 'unknown_register', 'Not a register.');
      ELSIF r ->> 'source_register' = r ->> 'target_register' THEN errs := errs || public.reg_err_item('/rules/' || i || '/source_register', 'same_register', 'A rule reads from ANOTHER register.'); END IF;
      IF coalesce(r ->> 'output', '') !~ '^[a-z][a-z0-9_]{0,40}$' THEN errs := errs || public.reg_err_item('/rules/' || i || '/output', 'invalid', 'A lower-case name.');
      ELSIF (r ->> 'target_register') || '.' || (r ->> 'output') = ANY (outs) THEN errs := errs || public.reg_err_item('/rules/' || i || '/output', 'duplicate', 'This register already has this output.');
      ELSE outs := outs || ((r ->> 'target_register') || '.' || (r ->> 'output')); END IF;
      IF r ? 'site_fallback' AND jsonb_typeof(r -> 'site_fallback') <> 'boolean' THEN errs := errs || public.reg_err_item('/rules/' || i || '/site_fallback', 'invalid', 'true or false.'); END IF;
      IF coalesce(r ->> 'direction', 'forward') NOT IN ('forward', 'reverse') THEN errs := errs || public.reg_err_item('/rules/' || i || '/direction', 'invalid', 'forward or reverse.'); END IF;
      IF coalesce(r ->> 'aggregate', '') NOT IN ('', 'count', 'sum', 'min', 'max') THEN errs := errs || public.reg_err_item('/rules/' || i || '/aggregate', 'invalid', 'count, sum, min or max.'); END IF;
      IF coalesce(r ->> 'direction', 'forward') = 'forward' AND coalesce(r ->> 'aggregate', '') <> '' THEN errs := errs || public.reg_err_item('/rules/' || i || '/aggregate', 'invalid', 'An aggregate needs direction reverse.'); END IF;
      IF coalesce(r ->> 'direction', 'forward') = 'reverse' THEN
        IF coalesce(r ->> 'aggregate', '') = '' THEN errs := errs || public.reg_err_item('/rules/' || i || '/aggregate', 'required', 'A reverse rule aggregates: count, sum, min or max.'); END IF;
        IF coalesce(r ->> 'link_field', '') = '' THEN errs := errs || public.reg_err_item('/rules/' || i || '/link_field', 'required', 'A reverse rule needs the link field of the source register.'); END IF;
      END IF;
      IF coalesce(r ->> 'source', '') <> 'external_party' AND NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = r ->> 'source_register' AND f.code = r ->> 'source' AND f.is_active) THEN
        errs := errs || public.reg_err_item('/rules/' || i || '/source', 'unknown_field', 'external_party or a field of the source register.');
      END IF;
      IF jsonb_typeof(r -> 'link_field') IS DISTINCT FROM 'null' AND r -> 'link_field' IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.register_fields f
        WHERE f.register_key = (CASE WHEN coalesce(r ->> 'direction', 'forward') = 'reverse' THEN r ->> 'source_register' ELSE r ->> 'target_register' END)
          AND f.code = r ->> 'link_field' AND f.is_active) THEN
        errs := errs || public.reg_err_item('/rules/' || i || '/link_field', 'unknown_field', 'A field of the target register (of the source register for a reverse rule), or null.');
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  before := public.derive_rules_json() - 'registers' - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('derive.rules', jsonb_build_object('rules', p_config -> 'rules', 'version', v + 1),
          'Cross-register derive rules: a value a register shows from another register, computed on read, only the configured value (see migration 0363).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.derive_rules_json();
  PERFORM public.log_audit_write('derive_rules_update', 'setting', 'derive.rules', before, after - 'registers' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- seeds: the five registers of G-B18 get the contractor / PR lookups of the other seven, and procurement gets the first rollups (I-2).
-- Append-only: a rule key the owner already edited is not touched.
DO $$
DECLARE cur jsonb; add jsonb;
BEGIN
  SELECT value INTO cur FROM public.settings WHERE key = 'derive.rules' FOR UPDATE;
  IF cur IS NULL THEN RETURN; END IF;
  WITH new_rules AS (
    SELECT * FROM jsonb_array_elements($rules$[
      {"key": "dismantle_procurement_contractor", "enabled": true, "target_register": "dismantle", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_order_id", "site_fallback": false},
      {"key": "dismantle_procurement_pr_no", "enabled": true, "target_register": "dismantle", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_order_id", "site_fallback": false},
      {"key": "change_control_procurement_contractor", "enabled": true, "target_register": "change_control", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_order_id", "site_fallback": false},
      {"key": "change_control_procurement_pr_no", "enabled": true, "target_register": "change_control", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_order_id", "site_fallback": false},
      {"key": "invoices_procurement_contractor", "enabled": true, "target_register": "invoices", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_record_id", "site_fallback": false},
      {"key": "invoices_procurement_pr_no", "enabled": true, "target_register": "invoices", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_record_id", "site_fallback": false},
      {"key": "contract_boq_procurement_contractor", "enabled": true, "target_register": "contract_boq", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_record_id", "site_fallback": false},
      {"key": "contract_boq_procurement_pr_no", "enabled": true, "target_register": "contract_boq", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_record_id", "site_fallback": false},
      {"key": "meetings_procurement_contractor", "enabled": true, "target_register": "meetings", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_record_id", "site_fallback": false},
      {"key": "meetings_procurement_pr_no", "enabled": true, "target_register": "meetings", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_record_id", "site_fallback": false},
      {"key": "procurement_invoice_count", "enabled": true, "target_register": "procurement", "output": "invoice_count", "source_register": "invoices", "source": "amount", "link_field": "procurement_record_id", "direction": "reverse", "aggregate": "count"},
      {"key": "procurement_invoiced_total", "enabled": true, "target_register": "procurement", "output": "invoiced_total", "source_register": "invoices", "source": "amount", "link_field": "procurement_record_id", "direction": "reverse", "aggregate": "sum"}
    ]$rules$::jsonb) AS r
  )
  SELECT coalesce(jsonb_agg(n.r), '[]'::jsonb) INTO add FROM new_rules n
  WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(cur -> 'rules', '[]'::jsonb)) e WHERE e ->> 'key' = n.r ->> 'key');
  IF jsonb_array_length(add) > 0 THEN
    UPDATE public.settings
       SET value = jsonb_build_object('rules', coalesce(cur -> 'rules', '[]'::jsonb) || add, 'version', coalesce((cur ->> 'version')::int, 0) + 1),
           updated_at = now()
     WHERE key = 'derive.rules';
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('derive_rules_update', 'setting', 'derive.rules', jsonb_build_object('seeded_rules', (SELECT jsonb_agg(x ->> 'key') FROM jsonb_array_elements(add) x)),
            'I-2/G-B18/G-B19: five registers gain procurement lookups; procurement gains the first rollups (invoice count and total).');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['derive_values(uuid[])', 'admin_save_derive_rules(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;

SELECT tpl_sync_all();
