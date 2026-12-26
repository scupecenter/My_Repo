-- 999931_definer_doors_close (ARCH46-28, tighten only): close the remaining definer-door debt and make the
-- gate blocking. Three parts, all tighten-only; signatures, ownership and results are unchanged.
--
-- 1. The door rule on the 57 writing SECURITY DEFINER functions still carried as known findings in
--    tools/checks/db-grants-baseline.txt (the last baseline debt of check-db-grants rule 2). Bodies are patched
--    in place on their stored text (the 9487/9998 pattern; never rebuilt from an old copy, so a later change to
--    a function survives and a function whose carrier has not merged yet is skipped here and patched when this
--    migration runs after it in a complete install). Idempotent: a body already carrying this door is skipped.
--    Tiers: user = a signed-in person, the signed job or the migration session; signed = a signed context (only
--    the API process can sign one: pre-login, token, job and internal-producer doors run inside user, job and
--    public transactions alike) or the migration session; reset = the signed context, the migration session, or
--    the reset-owner role itself, which owns the data-reset machinery. A bare session always gets
--    insufficient_privilege. EXECUTE is revoked from PUBLIC on every patched overload and pg_temp leaves each
--    touched function's search_path. LANGUAGE sql bodies keep their language, with definer_door_guard first.
-- 2. PUBLIC EXECUTE ends on every SECURITY DEFINER function in schema public (the 89-entry ratchet in
--    tools/checks/public-execute-allowlist.txt goes to zero): the application and owner roles that legitimately
--    call these doors are granted EXECUTE first, in the same transaction, then PUBLIC is revoked. Nothing that
--    could call a door through PUBLIC loses access except PUBLIC itself; RLS-policy resolvers keep working for
--    the application role and the owner roles. db/sql/app_grants.sql re-applies this loop on every deployment,
--    so a later redefinition or re-grant cannot silently re-open PUBLIC.
-- 3. The gates block: check-db-grants rule 2 is no longer warning-only (the baseline function debt above is
--    removed with this migration), CI runs it with --strict, and the db-security suite job loses its
--    continue-on-error. A new ungated writing definer, a new PUBLIC definer, or a db-security failure now
--    fails CI instead of being reported.
--
-- Numbering: 999931 sorts after 99993_committee_policy_links_guard and before 99994_integration_circuit_deadletter
-- in lexicographic migration order (99993 was taken on main by committee_policy_links_guard, so this
-- carrier renumbered), so it patches the latest body of each function in a complete
-- install. Merge order: after the carriers that define these functions; a carrier that later redefines one
-- without a door re-opens it and check-db-grants (now blocking) flags it again.
-- Mirror: db/sql/999931_definer_doors_close.sql (byte-identical to this migration).
-- definer-door-patch: auth_device_challenge_create,auth_device_check,auth_device_mail_failed,auth_passkey_challenge_create,auth_passkey_challenge_take,auth_pwreset_complete,auth_totp_self_begin_enrol,auth_totp_self_confirm_enrol,auth_totp_self_disable,calendar_feed_events,comment_react,comment_set_resolved,dash_build_facts,dash_build_facts_snap,data_reset_delete_unkept,doc_apply_spec,document_text_put,expiry_radar_notify,gmp_backfill,gmp_open_gates,hda_mark_batches,hgd_mark,hgd_unmark,idem_begin,idem_finish,idem_release,idem_sweep,idm_bootstrap_admin,idm_data_reset_identity,idm_set_two_factor_enforced,job_run_finish,job_run_start,link_triggers_run,log_system_write,mail_claim,mail_purge,mcs_finish,mina_apply_batch,mina_notes_add,mmp_approve_site,mmp_backfill,nmw_mark_site,outbound_claim,rcol_conversion,rl_fail_add,rl_hit,rl_reset,rl_sweep,site_milestones_refresh,site_status_refresh,sla_recalc_open,storage_export_purged,storage_meta_delete,storage_meta_put,storage_meta_rewrap,storage_meta_set_scan,wf_milestone_auto_date

-- Guard for the LANGUAGE sql functions (they cannot raise inline): same helper as 9998, recreated identically
-- so this migration also stands on a tree where 9998 has not merged yet. Not SECURITY DEFINER, grants nothing.
CREATE OR REPLACE FUNCTION public.definer_door_guard(p_kind text, p_name text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $guard$
BEGIN
  -- door rule (999931, tighten only): see the tier doors in the patch below.
  IF p_kind = 'user' THEN
    IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
       AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
      RAISE EXCEPTION '%: sign in or job context required', p_name USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF p_kind IN ('signed', 'internal', 'producer') THEN
    IF public.app_ctx() IS NULL AND NOT public.app_ctx_legacy() THEN
      RAISE EXCEPTION '%: signed context required', p_name USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    RAISE EXCEPTION 'definer_door_guard: unknown kind %', p_kind;
  END IF;
END $guard$;
REVOKE EXECUTE ON FUNCTION public.definer_door_guard(text, text) FROM PUBLIC;
DO $guard_grants$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app', 'sham_definer', 'pmis_definer', 'sham_migrator', 'pmis_migrator', 'sham_reset_owner', 'pmis_reset_owner', 'sham_identity_owner', 'pmis_identity_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.definer_door_guard(text, text) TO %I', r);
    END IF;
  END LOOP;
END $guard_grants$;

DO $patch$
DECLARE
  tier record;
  f record;
  def text;
  body text;
  door text;
  pos integer;
  patched integer := 0;
  skipped integer := 0;
BEGIN
  FOR tier IN
    SELECT * FROM (VALUES
      ('user', ARRAY[
    'comment_react', 'comment_set_resolved', 'idm_set_two_factor_enforced', 'auth_totp_self_begin_enrol',
    'auth_totp_self_confirm_enrol', 'auth_totp_self_disable'
      ]),
      ('reset', ARRAY[
    'data_reset_delete_unkept', 'idm_data_reset_identity'
      ]),
      ('signed', ARRAY[
    'auth_device_challenge_create', 'auth_device_check', 'auth_device_mail_failed', 'auth_passkey_challenge_create',
    'auth_passkey_challenge_take', 'auth_pwreset_complete', 'calendar_feed_events', 'dash_build_facts',
    'dash_build_facts_snap', 'doc_apply_spec', 'document_text_put', 'expiry_radar_notify',
    'gmp_backfill', 'gmp_open_gates', 'hda_mark_batches', 'hgd_mark',
    'hgd_unmark', 'idem_begin', 'idem_finish', 'idem_release',
    'idem_sweep', 'idm_bootstrap_admin', 'job_run_finish', 'job_run_start',
    'link_triggers_run', 'log_system_write', 'mail_claim', 'mail_purge',
    'mcs_finish', 'mina_apply_batch', 'mina_notes_add', 'mmp_approve_site',
    'mmp_backfill', 'nmw_mark_site', 'outbound_claim', 'rcol_conversion',
    'rl_fail_add', 'rl_hit', 'rl_reset', 'rl_sweep',
    'site_milestones_refresh', 'site_status_refresh', 'sla_recalc_open', 'storage_export_purged',
    'storage_meta_delete', 'storage_meta_put', 'storage_meta_rewrap', 'storage_meta_set_scan',
    'wf_milestone_auto_date'
      ])
    ) AS t(kind, names)
  LOOP
    FOR f IN
      SELECT p.oid, p.proname, p.oid::regprocedure AS sig, l.lanname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_language l ON l.oid = p.prolang
      WHERE n.nspname = 'public' AND p.proname = ANY (tier.names) AND p.prosecdef
      ORDER BY p.proname, p.oid
    LOOP
      def := pg_get_functiondef(f.oid);
      IF position('door rule (99993' IN def) > 0 OR position('door rule (9998' IN def) > 0 THEN
        skipped := skipped + 1;
        CONTINUE;
      END IF;
      door := CASE tier.kind
        WHEN 'user' THEN
          E'\n  -- door rule (999931, tighten only): a signed-in person, the signed job (via = job with a job_name) or the migration session; a bare session is refused.'
          || E'\n  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()'
          || E'\n     AND (public.app_ctx_get(''via'') IS DISTINCT FROM ''job'' OR public.app_ctx_get(''job_name'') IS NULL) THEN'
          || format(E'\n    RAISE EXCEPTION ''%s: sign in or job context required'' USING ERRCODE = ''insufficient_privilege'';', f.proname)
          || E'\n  END IF;'
        WHEN 'reset' THEN
          E'\n  -- door rule (999931, tighten only): a signed context, the migration session, or the reset-owner role that owns the data-reset machinery; a bare session is refused.'
          || E'\n  IF public.app_ctx() IS NULL AND NOT public.app_ctx_legacy()'
          || E'\n     AND current_user NOT IN (''sham_reset_owner'', ''pmis_reset_owner'') THEN'
          || format(E'\n    RAISE EXCEPTION ''%s: signed context or reset owner required'' USING ERRCODE = ''insufficient_privilege'';', f.proname)
          || E'\n  END IF;'
        ELSE
          E'\n  -- door rule (999931, tighten only): a signed context (only the API process can sign one) or the migration session; a bare session is refused.'
          || E'\n  IF public.app_ctx() IS NULL AND NOT public.app_ctx_legacy() THEN'
          || format(E'\n    RAISE EXCEPTION ''%s: signed context required'' USING ERRCODE = ''insufficient_privilege'';', f.proname)
          || E'\n  END IF;'
      END;
      def := replace(def, ', ' || chr(39) || 'pg_temp' || chr(39), '');
      IF f.lanname = 'plpgsql' THEN
        pos := position('AS $function$' IN def);
        IF pos = 0 THEN RAISE EXCEPTION '%: the body anchor was not found', f.proname; END IF;
        pos := pos + position('BEGIN' IN substr(def, pos)) - 1;
        IF pos < position('AS $function$' IN def) THEN RAISE EXCEPTION '%: the BEGIN anchor was not found', f.proname; END IF;
        def := left(def, pos + 4) || door || substr(def, pos + 5);
      ELSIF f.lanname = 'sql' THEN
        pos := position('AS $function$' IN def);
        IF pos = 0 THEN RAISE EXCEPTION '%: the body anchor was not found', f.proname; END IF;
        body := substr(def, pos + length('AS $function$'));
        body := left(body, length(body) - length(E'\n$function$'));
        def := left(def, pos - 1) || 'AS $function$'
               || format(E'\n  -- door rule (999931, tighten only): guard first, original statement after.\n  SELECT public.definer_door_guard(%L, %L);', tier.kind, f.proname)
               || body || E'\n$function$';
      ELSE
        RAISE EXCEPTION '%: language % cannot carry the door rule', f.proname, f.lanname;
      END IF;
      EXECUTE def;
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
      patched := patched + 1;
    END LOOP;
  END LOOP;
  RAISE NOTICE '999931: % definer function overload(s) patched, % already carrying a door', patched, skipped;
END $patch$;

-- Part 2: PUBLIC EXECUTE ends on every SECURITY DEFINER function in public. Grants first, revoke second, one
-- transaction: the application role and the owner roles keep exactly the access PUBLIC gave them, PUBLIC loses it.
DO $public_close$
DECLARE
  f record;
  r text;
  closed integer := 0;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef
      AND has_function_privilege('public', p.oid, 'EXECUTE')
    ORDER BY p.proname, p.oid
  LOOP
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app', 'sham_definer', 'pmis_definer', 'sham_migrator', 'pmis_migrator', 'sham_reset_owner', 'pmis_reset_owner', 'sham_identity_owner', 'pmis_identity_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', f.sig, r);
      END IF;
    END LOOP;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
    closed := closed + 1;
  END LOOP;
  RAISE NOTICE '999931: PUBLIC EXECUTE revoked on % SECURITY DEFINER function(s)', closed;
END $public_close$;
