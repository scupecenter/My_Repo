-- 1084_merge_companies (contract 0.15.1084): merge a duplicate company (an external party) into the one that stays (extra item 6, companies part; the sites part is 0823).
-- Mirror: db/sql/1084_merge_companies.sql (kept byte-identical).
--
-- A duplicate company (for example entered twice) is merged into the company that stays. Nothing is deleted and nothing is widened:
--   * external_parties.merged_into_party_id / merged_at / merged_by: the duplicate is hidden (is_active = false) and points at the company that stays; the row and its
--     history stay on it, so the audit trail and the old links keep resolving.
--   * company_merge_preview(keep, dup, resolutions): read only. For each table the number of rows that would move, what stays on the hidden duplicate, the
--     primary-contact clash when both companies have one, and the conflicts that make the merge refuse.
--   * admin_merge_companies(keep, dup, reason, resolutions): System Admin (admin.settings), reason, audited (company_merge) with the counts. Refused when the two
--     parties are the same or unknown, when their types differ, when either is a GECOL or HLC party (those feed the GECOL/HLC modules), when the company that stays is
--     hidden, or when the duplicate is already hidden or merged.
--   * The rows that MOVE (one transaction): external_party_contracts, company_contacts, company_documents, company_score_adjustments,
--     register_records.external_party_id, task_instances.external_party_id, task_delay_periods.external_party_id, daily_plan_rows.company_party_id,
--     the external_teams whose name the company that stays does not have, and the company_onboarding items the company that stays does not have. A team with the same
--     name, and an onboarding item both companies have, stay on the hidden duplicate.
--   * The primary contact: when only the duplicate has one it moves as is. When both companies have an active primary contact the admin picks (default keep): the
--     loser's is_primary is switched off and the contact itself moves and is never deleted.
--   * The audit log is append-only and is never rewritten.
-- Rights: the functions are owned by pmis_definer; the grants are column-level (UPDATE of the party column) on the moved tables only. No user permission changes.
ALTER TABLE external_parties ADD COLUMN IF NOT EXISTS merged_into_party_id uuid REFERENCES external_parties (id);
ALTER TABLE external_parties ADD COLUMN IF NOT EXISTS merged_at timestamptz;
ALTER TABLE external_parties ADD COLUMN IF NOT EXISTS merged_by uuid;
COMMENT ON COLUMN external_parties.merged_into_party_id IS '1084: the company this duplicate was merged into (the row is hidden, never deleted).';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['external_teams', 'external_party_contracts', 'company_contacts', 'company_documents', 'company_onboarding', 'company_score_adjustments'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, UPDATE (party_id) ON public.%I TO pmis_definer', t);
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['register_records', 'task_instances', 'task_delay_periods'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, UPDATE (external_party_id) ON public.%I TO pmis_definer', t);
    END IF;
  END LOOP;
  IF to_regclass('public.daily_plan_rows') IS NOT NULL THEN
    GRANT SELECT, UPDATE (company_party_id) ON public.daily_plan_rows TO pmis_definer;
  END IF;
  IF to_regclass('public.company_contacts') IS NOT NULL THEN
    GRANT UPDATE (is_primary) ON public.company_contacts TO pmis_definer;
  END IF;
  GRANT SELECT, UPDATE (is_active, merged_into_party_id, merged_at, merged_by) ON public.external_parties TO pmis_definer;
END $$;

-- (table, party column) pairs that move in the generic loop; external_teams, company_onboarding and the primary contact are settled apart.
CREATE OR REPLACE FUNCTION company_merge_tables() RETURNS TABLE (tbl text, col text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT * FROM (VALUES ('external_party_contracts', 'party_id'), ('company_contacts', 'party_id'), ('company_documents', 'party_id'),
    ('company_score_adjustments', 'party_id'), ('register_records', 'external_party_id'), ('task_instances', 'external_party_id'),
    ('task_delay_periods', 'external_party_id'), ('daily_plan_rows', 'company_party_id')) v(tbl, col)
$$;

-- The one clash: both companies have an active primary contact. winner is keep | duplicate (default keep: the company that stays keeps its primary contact).
CREATE OR REPLACE FUNCTION company_merge_clashes(p_keep uuid, p_dup uuid, p_res jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kc uuid; dc uuid; m text;
BEGIN
  SELECT id INTO kc FROM public.company_contacts WHERE party_id = p_keep AND is_primary AND is_active LIMIT 1;
  SELECT id INTO dc FROM public.company_contacts WHERE party_id = p_dup AND is_primary AND is_active LIMIT 1;
  IF kc IS NULL OR dc IS NULL THEN RETURN '[]'::jsonb; END IF;
  m := coalesce(nullif(btrim(coalesce((SELECT e ->> 'choice' FROM jsonb_array_elements(coalesce(p_res, '[]'::jsonb)) e
                                        WHERE e ->> 'table' = 'company_contacts' AND e ->> 'key' = 'primary' LIMIT 1), '')), ''), 'keep');
  IF m NOT IN ('keep', 'duplicate') THEN m := 'keep'; END IF;
  RETURN jsonb_build_array(jsonb_build_object('table', 'company_contacts', 'key', 'primary', 'label', 'Primary contact', 'keep_row', kc, 'duplicate_row', dc,
    'method', m, 'winner', m, 'needs_choice', false));
END $$;

CREATE OR REPLACE FUNCTION company_merge_preview(p_keep uuid, p_dup uuid, p_res jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k public.external_parties%ROWTYPE; d public.external_parties%ROWTYPE; r record;
  moving jsonb := '[]'::jsonb; stays jsonb := '[]'::jsonb; conflicts jsonb := '[]'::jsonb; clashes jsonb; n_dup bigint; n bigint;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO k FROM public.external_parties WHERE id = p_keep;
  SELECT * INTO d FROM public.external_parties WHERE id = p_dup;
  IF k.id IS NULL OR d.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'conflicts', jsonb_build_array(jsonb_build_object('code', 'unknown_party'))); END IF;
  IF k.id = d.id THEN conflicts := conflicts || jsonb_build_object('code', 'same_party'); END IF;
  IF k.type IS DISTINCT FROM d.type THEN conflicts := conflicts || jsonb_build_object('code', 'different_type', 'keep_type', k.type, 'duplicate_type', d.type); END IF;
  IF k.type::text IN ('gecol', 'hlc') OR d.type::text IN ('gecol', 'hlc') THEN conflicts := conflicts || jsonb_build_object('code', 'system_party'); END IF;
  IF NOT k.is_active THEN conflicts := conflicts || jsonb_build_object('code', 'keep_hidden'); END IF;
  IF NOT d.is_active OR d.merged_into_party_id IS NOT NULL THEN conflicts := conflicts || jsonb_build_object('code', 'duplicate_already_hidden'); END IF;
  clashes := public.company_merge_clashes(p_keep, p_dup, p_res);
  FOR r IN SELECT * FROM public.company_merge_tables() LOOP
    IF to_regclass('public.' || r.tbl) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE %I = $1', r.tbl, r.col) INTO n_dup USING p_dup;
    IF n_dup > 0 THEN moving := moving || jsonb_build_object('table', r.tbl, 'rows', n_dup); END IF;
  END LOOP;
  IF to_regclass('public.external_teams') IS NOT NULL THEN
    SELECT count(*) INTO n_dup FROM public.external_teams t WHERE t.party_id = p_dup
      AND NOT EXISTS (SELECT 1 FROM public.external_teams x WHERE x.party_id = p_keep AND x.name = t.name);
    IF n_dup > 0 THEN moving := moving || jsonb_build_object('table', 'external_teams', 'rows', n_dup); END IF;
    SELECT count(*) INTO n FROM public.external_teams t WHERE t.party_id = p_dup
      AND EXISTS (SELECT 1 FROM public.external_teams x WHERE x.party_id = p_keep AND x.name = t.name);
    IF n > 0 THEN stays := stays || jsonb_build_object('table', 'external_teams (same team name)', 'rows', n); END IF;
  END IF;
  IF to_regclass('public.company_onboarding') IS NOT NULL THEN
    SELECT count(*) INTO n_dup FROM public.company_onboarding o WHERE o.party_id = p_dup
      AND NOT EXISTS (SELECT 1 FROM public.company_onboarding x WHERE x.party_id = p_keep AND x.item_code = o.item_code);
    IF n_dup > 0 THEN moving := moving || jsonb_build_object('table', 'company_onboarding', 'rows', n_dup); END IF;
    SELECT count(*) INTO n FROM public.company_onboarding o WHERE o.party_id = p_dup
      AND EXISTS (SELECT 1 FROM public.company_onboarding x WHERE x.party_id = p_keep AND x.item_code = o.item_code);
    IF n > 0 THEN stays := stays || jsonb_build_object('table', 'company_onboarding (item on both)', 'rows', n); END IF;
  END IF;
  RETURN jsonb_build_object('ok', jsonb_array_length(conflicts) = 0, 'keep', jsonb_build_object('id', k.id, 'name', k.name, 'type', k.type),
    'duplicate', jsonb_build_object('id', d.id, 'name', d.name, 'type', d.type), 'moves', moving, 'stays', stays, 'clashes', clashes, 'conflicts', conflicts);
END $$;

CREATE OR REPLACE FUNCTION admin_merge_companies(p_keep uuid, p_dup uuid, p_reason text, p_res jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pv jsonb; moved jsonb := '[]'::jsonb; n bigint; r record; winner text; kc uuid; dc uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.external_parties WHERE id IN (p_keep, p_dup) ORDER BY id FOR UPDATE;
  pv := public.company_merge_preview(p_keep, p_dup, p_res);
  IF NOT (pv ->> 'ok')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/duplicate', 'merge_refused', pv -> 'conflicts' ->> 0)));
  END IF;
  -- the primary contact: demote the loser (the contact itself moves and is never deleted)
  winner := coalesce(pv -> 'clashes' -> 0 ->> 'winner', 'keep');
  SELECT id INTO kc FROM public.company_contacts WHERE party_id = p_keep AND is_primary AND is_active LIMIT 1;
  SELECT id INTO dc FROM public.company_contacts WHERE party_id = p_dup AND is_primary AND is_active LIMIT 1;
  IF kc IS NOT NULL AND dc IS NOT NULL THEN
    IF winner = 'duplicate' THEN
      UPDATE public.company_contacts SET is_primary = false, updated_at = now() WHERE id = kc;
    ELSE
      UPDATE public.company_contacts SET is_primary = false, updated_at = now() WHERE id = dc;
    END IF;
  END IF;
  FOR r IN SELECT * FROM public.company_merge_tables() LOOP
    IF to_regclass('public.' || r.tbl) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('UPDATE public.%I SET %I = $1 WHERE %I = $2', r.tbl, r.col, r.col) USING p_keep, p_dup;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN moved := moved || jsonb_build_object('table', r.tbl, 'rows', n); END IF;
  END LOOP;
  IF to_regclass('public.external_teams') IS NOT NULL THEN
    UPDATE public.external_teams t SET party_id = p_keep WHERE t.party_id = p_dup
      AND NOT EXISTS (SELECT 1 FROM public.external_teams x WHERE x.party_id = p_keep AND x.name = t.name);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN moved := moved || jsonb_build_object('table', 'external_teams', 'rows', n); END IF;
  END IF;
  IF to_regclass('public.company_onboarding') IS NOT NULL THEN
    UPDATE public.company_onboarding o SET party_id = p_keep WHERE o.party_id = p_dup
      AND NOT EXISTS (SELECT 1 FROM public.company_onboarding x WHERE x.party_id = p_keep AND x.item_code = o.item_code);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN moved := moved || jsonb_build_object('table', 'company_onboarding', 'rows', n); END IF;
  END IF;
  UPDATE public.external_parties SET is_active = false, merged_into_party_id = p_keep, merged_at = now(), merged_by = public.app_actor() WHERE id = p_dup;
  PERFORM public.log_audit_write('company_merge', 'external_party', p_dup::text, jsonb_build_object('party', pv -> 'duplicate'),
    jsonb_build_object('merged_into', pv -> 'keep', 'moved', moved, 'stays', pv -> 'stays', 'clashes', pv -> 'clashes'), p_reason);
  RETURN jsonb_build_object('ok', true, 'keep', pv -> 'keep', 'duplicate', pv -> 'duplicate', 'moved', moved, 'stays', pv -> 'stays', 'clashes', pv -> 'clashes');
END $$;

DO $$
DECLARE f text;
BEGIN
  DROP FUNCTION IF EXISTS public.admin_merge_companies(uuid, uuid, text);
  DROP FUNCTION IF EXISTS public.company_merge_preview(uuid, uuid);
  FOREACH f IN ARRAY ARRAY['company_merge_clashes(uuid,uuid,jsonb)', 'company_merge_preview(uuid,uuid,jsonb)', 'admin_merge_companies(uuid,uuid,text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
