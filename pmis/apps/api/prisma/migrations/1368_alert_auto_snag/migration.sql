-- 1368_alert_auto_snag (FINAL-T4 part 2): the alert kind result_failed (1086) can raise the snag itself. OFF by default, per rule (so per register).
-- Mirror: db/sql/1368_alert_auto_snag.sql (kept identical to prisma/migrations/1368_alert_auto_snag/migration.sql).
--
-- New optional param of result_failed:  auto_snag {snag_type: <active snag type code>, severity: <active severity code or name>, scope: 'CW' | 'TE'}
-- A rule without auto_snag behaves exactly as before (notice only). With it, the daily run (alert_rules_run) also calls alert_auto_snag(rule, record) for every record the
-- rule already selects (current, not voided, failing value, snag link field empty when one is named). alert_auto_snag:
--   * raises ONE snag per rule and record, ever: the row (rule, 'autosnag', record) of alert_rule_fires is the memory, written together with the snag;
--   * needs the record to have a site, an active snag type of the chosen stream and an active severity; when one is missing it raises nothing and the next daily run tries again;
--   * writes the snag as the internal System actor (raised_by and found_by = system_user_id()), so nobody who signs in is named as its author and nobody is barred from approving its closure;
--   * audits 'snag_raise' with the actor System and the reason 'automatic, rule <code>';
--   * notifies the entry level of the snag like a hand-raised one (qc_notify_level).
-- It does not write to the register record (no snag link is filled): the memory row above is what stops a second snag.
--
-- THE SYSTEM ACTOR is one users row with a fixed id, made as the tombstone that 0089 already defines for a permanently deleted user: status disabled, deleted_at and purged_at set,
-- the e-mail is the placeholder purged-<id>@purged.invalid, no employee ID, phone or Entra id, display name 'System'. So by the rules that already exist: it cannot sign in (no
-- credential, no TOTP, no recovery code, no session, no identifier to look up), it cannot be restored (a purged user cannot), it holds no role, no group, no delegation and no grant,
-- and every list, picker, search and count that hides deleted users (deleted_at IS NULL, status = 'active') hides it, and the Users screen lists purged users nowhere. History readers
-- that resolve a user id to a display name show 'System'. No identity, permission or sign-in code is changed: the row is inserted by the migration role, which the users backstop exempts.
--
-- The params check and the daily run are accumulating objects, patched in place and idempotently as in 0408 and 1086. No table, no new grant (the functions are owned by
-- pmis_definer, which already writes snags and the audit log for qc_raise_snag), no setting.

-- 0. the System actor
INSERT INTO public.users (id, email, display_name, status, deleted_at, delete_reason, purged_at, purge_reason, purged_identifiers, updated_at)
VALUES ('00000000-0000-4000-a000-000000000001', 'purged-00000000-0000-4000-a000-000000000001@purged.invalid', 'System', 'disabled', now(),
        'Internal System actor of automatic actions: not a person and no sign-in.', now(), 'Internal System actor: no sign-in, no identifiers.',
        '{"system": true}'::jsonb, now())
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION system_user_id() RETURNS uuid
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT '00000000-0000-4000-a000-000000000001'::uuid $$;

-- 1. the params check
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('auto_snag' IN def) = 0 THEN
    IF position('- ''snag_field'' <> ''{}''::jsonb' IN def) = 0 THEN RAISE EXCEPTION 'alert_rule_params_errs: the result_failed allow-list anchor was not found'; END IF;
    def := replace(def, '- ''snag_field'' <> ''{}''::jsonb', '- ''snag_field'' - ''auto_snag'' <> ''{}''::jsonb');
    def := replace(def, 'This kind takes register_key, field_code, fail_values and snag_field.', 'This kind takes register_key, field_code, fail_values, snag_field and auto_snag.');
    ins := $ins$
    IF p_params ? 'auto_snag' THEN
      IF jsonb_typeof(p_params -> 'auto_snag') IS DISTINCT FROM 'object' OR (p_params -> 'auto_snag') - 'snag_type' - 'severity' - 'scope' <> '{}'::jsonb THEN
        errs := errs || jsonb_build_object('path', '/params/auto_snag', 'code', 'invalid', 'message', 'auto_snag takes snag_type, severity and scope.');
      ELSE
        IF jsonb_typeof(p_params -> 'auto_snag' -> 'snag_type') IS DISTINCT FROM 'string'
           OR NOT EXISTS (SELECT 1 FROM public.snag_types st WHERE st.code = p_params -> 'auto_snag' ->> 'snag_type' AND st.is_active) THEN
          errs := errs || jsonb_build_object('path', '/params/auto_snag/snag_type', 'code', 'invalid', 'message', 'snag_type must be the code of an active snag type.');
        END IF;
        IF jsonb_typeof(p_params -> 'auto_snag' -> 'severity') IS DISTINCT FROM 'string' OR public.qc_severity_code(p_params -> 'auto_snag' ->> 'severity') IS NULL THEN
          errs := errs || jsonb_build_object('path', '/params/auto_snag/severity', 'code', 'invalid', 'message', 'severity must be an active snag severity.');
        END IF;
        IF coalesce(p_params -> 'auto_snag' ->> 'scope', '') NOT IN ('CW', 'TE') THEN
          errs := errs || jsonb_build_object('path', '/params/auto_snag/scope', 'code', 'invalid', 'message', 'scope is CW or TE.');
        END IF;
      END IF;
    END IF;
$ins$;
    -- the block goes right after the fail_values check, the last one of the result_failed branch
    IF regexp_replace(def, '(fail_values is 1 to 20 texts of up to 100 characters\.''\);\s*END IF;)', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the fail_values anchor was not found';
    END IF;
    def := regexp_replace(def, '(fail_values is 1 to 20 texts of up to 100 characters\.''\);\s*END IF;)', '\1' || replace(ins, '\', '\\'));
    EXECUTE def;
  END IF;
END $$;

-- 2. the snag writer of the daily run
CREATE OR REPLACE FUNCTION alert_auto_snag(p_rule uuid, p_record uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.alert_rules; cfg jsonb; rec public.register_records; si public.sites; st public.snag_types; sc text; sev text; who uuid := public.system_user_id(); sid uuid; lbl text; res text;
BEGIN
  SELECT * INTO r FROM public.alert_rules x WHERE x.id = p_rule AND x.enabled AND x.kind = 'result_failed';
  IF NOT FOUND THEN RETURN NULL; END IF;
  cfg := r.params -> 'auto_snag';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.alert_rule_fires f WHERE f.rule_id = r.id AND f.period_key = 'autosnag' AND f.target = p_record::text) THEN RETURN NULL; END IF;
  SELECT * INTO rec FROM public.register_records x WHERE x.id = p_record AND x.register_key = r.params ->> 'register_key' AND x.is_current AND x.state <> 'voided';
  IF NOT FOUND OR rec.site_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO si FROM public.sites x WHERE x.id = rec.site_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO st FROM public.snag_types x WHERE x.code = cfg ->> 'snag_type' AND x.is_active;
  sc := upper(coalesce(cfg ->> 'scope', ''));
  sev := public.qc_severity_code(cfg ->> 'severity');
  IF st.id IS NULL OR sev IS NULL OR sc NOT IN ('CW', 'TE') OR (st.stream IS NOT NULL AND st.stream <> sc) THEN RETURN NULL; END IF;
  lbl := coalesce(public.reg_label(rec.id), rec.id::text);
  res := coalesce(rec.data ->> (r.params ->> 'field_code'), '');
  INSERT INTO public.snags (site_id, region_id, snag_type_id, scope, description, title, severity, status, raised_by, found_by, raised_at, updated_at)
  VALUES (si.id, si.region_id, st.id, sc,
          'Raised automatically by the alert rule ' || r.code || ' from ' || lbl || ' (register ' || (r.params ->> 'register_key') || ', result ' || res || ').',
          left('Failed result: ' || lbl, 200), sev, 'open', who, who, clock_timestamp(), clock_timestamp())
  RETURNING id INTO sid;
  INSERT INTO public.alert_rule_fires (rule_id, period_key, target) VALUES (r.id, 'autosnag', p_record::text) ON CONFLICT DO NOTHING;
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
  VALUES ('snag_raise', 'snag', sid::text, si.id, si.region_id, NULL, public.qc_snag_snap(sid), left('automatic, rule ' || r.code, 2000), who);
  PERFORM public.qc_notify_level(sid, 'entry', NULL, 'snag_raised', 'A snag waits for photos of the fix');
  RETURN sid;
END $$;

-- 3. the daily run calls it for every record the result_failed rule selects
DO $$
DECLARE def text; anc text := 'coalesce(r.link, ''/registers/'' || (r.params ->> ''register_key'')), c.mk);';
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('alert_auto_snag' IN def) = 0 THEN
    IF position(anc IN def) = 0 THEN RAISE EXCEPTION 'alert_rules_run: the result_failed anchor was not found'; END IF;
    EXECUTE replace(def, anc, anc || E'\n        IF r.params ? ''auto_snag'' THEN PERFORM public.alert_auto_snag(r.id, c.rid2); END IF;');
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION alert_auto_snag(uuid, uuid) OWNER TO pmis_definer;
  GRANT EXECUTE ON FUNCTION system_user_id() TO PUBLIC;
  REVOKE ALL ON FUNCTION alert_auto_snag(uuid, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION alert_auto_snag(uuid, uuid) TO pmis_definer;
END $$;
