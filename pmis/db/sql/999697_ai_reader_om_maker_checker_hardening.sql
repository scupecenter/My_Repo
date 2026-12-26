-- 999697_ai_reader_om_maker_checker_hardening: items 37+38 inside #4416,
-- forward migration. The applied 9592/999696 doors are NOT edited; this
-- migration redefines/extends them in place. Sequenced after the O&M
-- carriers: it creates no O&M table and invents no O&M row.
--
-- Item 38: the AI record reader gains the O&M kinds (handover batch,
-- custody transfer, O&M ticket, NOC event, asset) through ONE database
-- door. The app role holds no SELECT on the O&M tables (their carriers
-- revoke it), so the door is SECURITY DEFINER and re-checks everything in
-- the database, on every call:
--   * a signed-in actor, never the break-glass account;
--   * the ai_read.om scope (added to ai_read_scopes below; no role holds
--     it by default, an admin grants it in the permission grid) on top of
--     ai view and a mode that is not off, exactly like every other scope;
--   * the caller's own unit view right (sites for handover/custody/asset,
--     corrective_work_orders for ticket/NOC), so an ai_read scope alone
--     never widens past the unit permission;
--   * region visibility (app_region_read, through the site where the row
--     carries a site and no region), project visibility
--     (app_site_project_visible / app_project_visible, which is also the
--     contractor boundary: a contractor outside the project sees absence),
--     and, once the O&M custody scope exists, Delivery-vs-O&M custody
--     visibility (om_custody_visible on owning_unit).
-- A row outside that scope is absent, the same shape as a missing id, in
-- read, list and count alike. While an O&M table does not exist yet (this
-- migration sorts before the O&M carriers on a fresh install) the door
-- answers absent/empty; once the carriers land it reads the real rows.
-- Only allowlisted scalar fields leave the door; party ids, actor ids and
-- free-text decision reasons never do. Masked fields are omitted by the
-- API as for every kind. can_execute stays false; nothing here writes.
--
-- Item 37 hardening: ai_write_sensitive now scans field names at any
-- depth of the proposed body (nested objects and arrays), matching the
-- API twin classifyProposal, so a sovereign or sensitive field cannot be
-- hidden one level down. Classification only; the propose/decide/second
-- doors of 999696 are unchanged and keep enforcing it. The bare-literal
-- array appends of 999696 are cast ::text here (text[] || 'literal' is a
-- malformed-array error in PostgreSQL, proven on a local cluster), so the
-- sovereign-register and sensitive-category paths answer instead of raising.
-- Mirror: db/sql/999697_ai_reader_om_maker_checker_hardening.sql
-- (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- The om scope joins the ai_read scopes (9592 body, one scope added).
CREATE OR REPLACE FUNCTION public.ai_read_scopes() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(s.scope ORDER BY s.scope), '[]'::jsonb)
  FROM unnest(ARRAY['companies', 'dashboards', 'documents', 'om', 'registers', 'reports', 'sites', 'tasks', 'warehouse']) AS s(scope)
  WHERE (public.ai_cfg() ->> 'access') <> 'off'
    AND public.app_has_permission(public.app_actor(), 'ai', 'view')
    AND (public.app_has_permission(public.app_actor(), 'ai_read.' || s.scope, 'view')
         OR public.app_has_permission(public.app_actor(), 'ai_read', 'view'));
$$;

-- Item 37: recursive field-name scan (999696 classification, deepened).
CREATE OR REPLACE FUNCTION public.ai_write_sensitive(p_scope text, p_kind text, p_target jsonb, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  reg text := coalesce(nullif(p_payload ->> 'register_key', ''), p_target ->> 'register_key', '');
  reasons text[] := '{}';
  ban text[] := '{}';
  field text;
BEGIN
  IF reg <> '' AND p_scope <> 'comments' AND coalesce(p_kind, '') <> 'comment_record'
     AND reg ~* '(^|[._-])(pac|fac|custody|retention|handover)([._-]|$)|custody_transfer|retention_release|handover_batch' THEN
    ban := ban || 'sovereign_register'::text;
  END IF;
  DECLARE
    nodes jsonb[] := CASE WHEN jsonb_typeof(p_payload -> 'body') IN ('object', 'array')
                          THEN ARRAY[p_payload -> 'body'] ELSE '{}'::jsonb[] END;
    next_nodes jsonb[];
    node jsonb;
    child jsonb;
    seen int := 0;
  BEGIN
    FOR depth IN 0..8 LOOP
      EXIT WHEN cardinality(nodes) = 0 OR seen >= 500;
      next_nodes := '{}';
      FOREACH node IN ARRAY nodes LOOP
        IF jsonb_typeof(node) = 'object' THEN
          FOR field, child IN SELECT key, value FROM jsonb_each(node) LOOP
            seen := seen + 1;
            IF field ~* '(^|[._-])(pac|fac)([._-]|$)|pac_(issue|issued|date|status)|fac_(issue|issued|date|status)|custody_(transfer|owner|handover)|retention_(release|released|amount)|contract_owner|operational_custody' THEN
              ban := ban || ('sovereign_field:' || left(field, 60));
            END IF;
            IF field ~* '(amount|price|cost|budget|salary|wage|payment|invoice|bank|iban|account_no|tax|discount|total|balance|password|secret|token|api_?key|private_?key|credential|national|passport|identity|phone|mobile|email|address|birth|medical|health|compensation|retention|custody|asset|serial)' THEN
              reasons := reasons || ('sensitive_field:' || left(field, 60));
            END IF;
            IF jsonb_typeof(child) IN ('object', 'array') THEN
              next_nodes := next_nodes || child;
            END IF;
          END LOOP;
        ELSIF jsonb_typeof(node) = 'array' THEN
          FOR child IN SELECT elem FROM jsonb_array_elements(node) AS elem LOOP
            IF jsonb_typeof(child) IN ('object', 'array') THEN
              next_nodes := next_nodes || child;
            END IF;
          END LOOP;
        END IF;
      END LOOP;
      nodes := next_nodes;
    END LOOP;
  END;
  IF p_scope = 'status_moves' OR p_kind IN ('record_transition', 'task_transition') THEN
    reasons := reasons || 'status_move'::text;
  END IF;
  IF p_scope = 'documents' OR p_kind = 'task_document' THEN
    reasons := reasons || 'document_attachment'::text;
  END IF;
  IF reg <> '' THEN
    IF reg ~* '(asset|warehouse|serial|inventory|spare)' THEN reasons := reasons || 'sensitive_asset'::text; END IF;
    IF reg ~* '(custody|handover)' THEN reasons := reasons || 'sensitive_custody'::text; END IF;
    IF reg ~* '(contract|procurement|purchase|tender|bid|vendor|supplier)' THEN reasons := reasons || 'sensitive_contract'::text; END IF;
    IF reg ~* '(invoice|payment|financial|finance|budget|salary|payroll|bank|retention|billing)' THEN reasons := reasons || 'sensitive_financial'::text; END IF;
    IF reg ~* '(operational|operations|maintenance|ticket|incident|outage|sla|noc|permit|work_order)' THEN reasons := reasons || 'sensitive_operational'::text; END IF;
  END IF;
  IF coalesce(p_payload ->> 'text', '') ~* '\m(password|secret|token|api[_ -]?key|private[_ -]?key|iban|bank account|salary)\M' THEN
    reasons := reasons || 'sensitive_text'::text;
  END IF;
  SELECT coalesce(array_agg(DISTINCT r), '{}') INTO reasons FROM unnest(reasons) AS r;
  SELECT coalesce(array_agg(DISTINCT b), '{}') INTO ban FROM unnest(ban) AS b;
  RETURN jsonb_build_object(
    'sensitive', cardinality(reasons) > 0,
    'reasons', to_jsonb(reasons),
    'maker_checker_required', cardinality(reasons) > 0,
    'hard_banned', cardinality(ban) > 0,
    'ban_reasons', to_jsonb(ban));
END $$;

-- Item 38 door. One closed kind list; the table and unit per kind are
-- fixed here, never taken from the caller.
CREATE OR REPLACE FUNCTION public.ai_om_kind(p_kind text)
RETURNS TABLE(tbl text, unit text, display_keys text[], field_keys text[])
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT k.tbl, k.unit, k.display_keys, k.field_keys FROM (VALUES
    ('om-handover-batch', 'handover_batches', 'sites',
     ARRAY['code', 'title', 'id'],
     ARRAY['code', 'title', 'trigger_type', 'scope', 'status', 'outcome',
           'verification_status', 'contract_owner', 'operational_custodian',
           'pac_date', 'dlp_start', 'dlp_end', 'dlp_months', 'fac_date',
           'hoto_date', 'hypercare_days', 'decided_at', 'created_at', 'updated_at']),
    ('om-custody-transfer', 'custody_transfers', 'sites',
     ARRAY['entity_ref', 'id'],
     ARRAY['discipline', 'item_type', 'contract_owner', 'operational_custody',
           'custody_kind', 'custody_phase', 'verification', 'entity_type',
           'entity_ref', 'from_kind', 'to_kind', 'trigger_type', 'decision',
           'dlp_status', 'decided_at', 'transferred_at', 'created_at']),
    ('om-ticket', 'om_tickets', 'corrective_work_orders',
     ARRAY['source_ref', 'id'],
     ARRAY['source_ref', 'site_code', 'severity', 'priority', 'work_type',
           'status', 'dlp', 'sla_state', 'opened_at', 'first_response_at',
           'resolved_at', 'closed_at', 'dlp_due_at', 'created_at', 'updated_at']),
    ('om-noc-event', 'om_noc_events', 'corrective_work_orders',
     ARRAY['source_ref', 'id'],
     ARRAY['source_ref', 'site_code', 'alarm_code', 'severity', 'planned',
           'approved_maintenance', 'started_at', 'acknowledged_at',
           'restored_at', 'created_at', 'updated_at']),
    ('om-asset', 'asset_lifecycle', 'sites',
     ARRAY['code', 'title_en', 'id'],
     ARRAY['code', 'asset_ref', 'site_ref', 'asset_kind', 'title_en',
           'title_ar', 'installed_date', 'warranty_start', 'warranty_end',
           'maintenance_interval_days', 'last_maintenance_date', 'condition',
           'replacement_due', 'status', 'version'])
  ) AS k(kind, tbl, unit, display_keys, field_keys)
  WHERE k.kind = p_kind;
$$;

-- The caller gate, shared by read/list/count: signed in, not break-glass,
-- ai_read.om scope, and the kind's unit view right. False = absent.
CREATE OR REPLACE FUNCTION public.ai_om_caller_ok(p_unit text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = a AND coalesce(u.is_break_glass, false)) THEN
    RETURN false;
  END IF;
  IF NOT public.ai_can_read('om') THEN RETURN false; END IF;
  RETURN public.app_has_permission(a, p_unit, 'view'::"PermissionAction");
END $$;

-- Visibility predicate over alias t of one O&M table, built only from
-- columns and helpers that exist on this database, so the same door is
-- correct before, during and after the O&M carriers land. Every fragment
-- fails closed.
CREATE OR REPLACE FUNCTION public.ai_om_visibility(p_tbl text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cols text[];
  pred text := 'true';
BEGIN
  SELECT array_agg(a.attname) INTO cols
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = p_tbl
     AND a.attnum > 0 AND NOT a.attisdropped;
  IF cols IS NULL THEN RETURN 'false'; END IF;
  IF 'removed_at' = ANY (cols) THEN
    pred := pred || ' AND t.removed_at IS NULL';
  END IF;
  IF 'region_id' = ANY (cols) THEN
    pred := pred || ' AND ((t.region_id IS NULL AND coalesce(current_setting(''app.region_ids'', true), '''') <> '''')'
                 || ' OR public.app_region_read(false, t.region_id))';
  END IF;
  IF 'site_id' = ANY (cols) THEN
    pred := pred || ' AND public.app_site_project_visible(t.site_id)';
    IF NOT ('region_id' = ANY (cols)) THEN
      pred := pred || ' AND EXISTS (SELECT 1 FROM public.sites s WHERE s.id = t.site_id'
                   || ' AND public.app_region_read(false, s.region_id))';
    END IF;
  END IF;
  IF 'project_id' = ANY (cols) THEN
    pred := pred || ' AND public.app_project_visible(t.project_id)';
  END IF;
  IF 'owning_unit' = ANY (cols)
     AND to_regprocedure('public.om_custody_visible(text)') IS NOT NULL THEN
    pred := pred || ' AND public.om_custody_visible(t.owning_unit)';
  END IF;
  IF p_tbl = 'asset_lifecycle' AND 'site_ref' = ANY (cols)
     AND to_regprocedure('public.site_esg_asset_scope_visible(text)') IS NOT NULL THEN
    pred := pred || ' AND public.site_esg_asset_scope_visible(t.site_ref)';
  END IF;
  RETURN pred;
END $$;

-- One visible row as {id, display, fields}, or NULL when hidden, missing,
-- or the O&M table has not landed yet.
CREATE OR REPLACE FUNCTION public.ai_om_record(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record;
  row_json jsonb;
  fields jsonb := '{}'::jsonb;
  display text;
  key text;
BEGIN
  SELECT * INTO k FROM public.ai_om_kind(p_kind);
  IF NOT FOUND OR p_id IS NULL THEN RETURN NULL; END IF;
  IF to_regclass('public.' || k.tbl) IS NULL THEN RETURN NULL; END IF;
  IF NOT public.ai_om_caller_ok(k.unit) THEN RETURN NULL; END IF;
  EXECUTE format(
    'SELECT to_jsonb(t) FROM public.%I t WHERE t.id = $1 AND (%s)',
    k.tbl, public.ai_om_visibility(k.tbl))
    INTO row_json USING p_id;
  IF row_json IS NULL THEN RETURN NULL; END IF;
  FOREACH key IN ARRAY k.field_keys LOOP
    IF row_json ? key AND jsonb_typeof(row_json -> key) IN ('string', 'number', 'boolean', 'null') THEN
      fields := fields || jsonb_build_object(key, row_json -> key);
    END IF;
  END LOOP;
  display := NULL;
  FOREACH key IN ARRAY k.display_keys LOOP
    IF display IS NULL AND coalesce(row_json ->> key, '') <> '' THEN
      display := row_json ->> key;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('id', row_json ->> 'id',
                            'display', coalesce(display, row_json ->> 'id'),
                            'fields', fields);
END $$;

-- Visible ids and display lines, page by page, with the visible total.
CREATE OR REPLACE FUNCTION public.ai_om_list(p_kind text, p_pat text, p_take int, p_skip int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record;
  items jsonb;
  total bigint;
  display_expr text;
BEGIN
  SELECT * INTO k FROM public.ai_om_kind(p_kind);
  IF NOT FOUND THEN RETURN jsonb_build_object('items', '[]'::jsonb, 'total', 0); END IF;
  IF to_regclass('public.' || k.tbl) IS NULL OR NOT public.ai_om_caller_ok(k.unit) THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'total', 0);
  END IF;
  display_expr := 'coalesce('
    || (SELECT string_agg(format('nullif(to_jsonb(t) ->> %L, '''')', dk), ', ')
          FROM unnest(k.display_keys) AS dk)
    || ', t.id::text)';
  EXECUTE format(
    'SELECT count(*) FROM public.%I t WHERE (%s)'
    || ' AND ($1::text IS NULL OR (%s) ILIKE $1 OR t.id::text ILIKE $1)',
    k.tbl, public.ai_om_visibility(k.tbl), display_expr)
    INTO total USING p_pat;
  EXECUTE format(
    'SELECT coalesce(jsonb_agg(x ORDER BY x.display, x.id), ''[]''::jsonb) FROM ('
    || ' SELECT t.id::text AS id, (%s) AS display FROM public.%I t WHERE (%s)'
    || ' AND ($1::text IS NULL OR (%s) ILIKE $1 OR t.id::text ILIKE $1)'
    || ' ORDER BY display, t.id LIMIT $2 OFFSET $3) x',
    display_expr, k.tbl, public.ai_om_visibility(k.tbl), display_expr)
    INTO items USING p_pat, greatest(1, least(coalesce(p_take, 1), 10000)), greatest(0, coalesce(p_skip, 0));
  RETURN jsonb_build_object('items', items, 'total', total);
END $$;

CREATE OR REPLACE FUNCTION public.ai_om_count(p_kind text, p_pat text) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((public.ai_om_list(p_kind, p_pat, 1, 0) ->> 'total')::bigint, 0);
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_read_scopes()',
                           'ai_write_sensitive(text,text,jsonb,jsonb)',
                           'ai_om_kind(text)', 'ai_om_caller_ok(text)',
                           'ai_om_visibility(text)', 'ai_om_record(text,uuid)',
                           'ai_om_list(text,text,int,int)', 'ai_om_count(text,text)'] LOOP
    IF f <> 'ai_read_scopes()' THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
  -- The definer doors read the O&M tables only where they already exist;
  -- their own carriers grant pmis_definer when they land after this.
  FOREACH f IN ARRAY ARRAY['handover_batches', 'custody_transfers',
                           'om_tickets', 'om_noc_events', 'asset_lifecycle',
                           'sites'] LOOP
    IF to_regclass('public.' || f) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', f);
    END IF;
  END LOOP;
  -- The caller gate reads only the break-glass flag; column grant, nothing more.
  IF to_regclass('public.users') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT (id, is_break_glass) ON public.users TO pmis_definer';
  END IF;
  -- The definer door calls the shared visibility/permission helpers; grant
  -- EXECUTE on each one that exists so the door never depends on PUBLIC.
  FOREACH f IN ARRAY ARRAY['public.app_actor()',
                           'public.app_has_permission(uuid,text,text)',
                           'public.app_has_permission(uuid,text,"PermissionAction")',
                           'public.ai_can_read(text)', 'public.ai_cfg()',
                           'public.app_region_read(boolean,integer)',
                           'public.app_site_project_visible(uuid)',
                           'public.app_project_visible(uuid)',
                           'public.om_custody_visible(text)',
                           'public.site_esg_asset_scope_visible(text)'] LOOP
    IF to_regprocedure(f) IS NOT NULL THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'ai_reader_om_maker_checker_hardening_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999697, 'items', jsonb_build_array(37, 38),
                           'doors', jsonb_build_array('ai_read_scopes', 'ai_write_sensitive',
                                                      'ai_om_record', 'ai_om_list', 'ai_om_count'),
                           'scope', 'ai_read.om'),
        'Migration 999697: item 38 AI reader O&M kinds through one gated door (ai_read.om scope, unit view, region/project/custody visibility, absent when hidden or not yet landed) and item 37 recursive sensitive/sovereign field classification. can_execute stays false.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'ai_reader_om_maker_checker_hardening_applied');
