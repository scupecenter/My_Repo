-- 202701021259_site_code_change: same Site ID after a cancellation, and an audited way to change a Site ID (spec docs/plans/specs/site-cancel-flow.md; contract 0.15.4071).
-- Mirror: db/sql/202701021259_site_code_change.sql (kept identical to prisma/migrations/202701021259_site_code_change/migration.sql).
--
--   1. sites.site_code is unique among non-cancelled sites only: a cancelled site releases its Site ID; a merged (hidden) site keeps it. The partial unique
--      index is the hard rule. site_new_clean (the 0185 wrapper over site_new_clean_core) turns the cancelled-only duplicate error into the warning
--      duplicate_cancelled - never a block; an active site with the Site ID, and a waiting draft with it, still block. Every create path (the manual form, the New sites template, bulk
--      batches, Master creation) keeps calling site_new_clean and so gets the same warning: no create path changes.
--   2. site_uncancel_guard: restoring a cancelled site whose Site ID an active site now holds is refused (duplicate_active_site, with the active site in
--      extra): change the Site ID of the site being restored (site_admin_change_code), or leave it cancelled. A BEFORE trigger on overall_status, so every
--      restore path (the Change Control withdrawal of 0061 and any future one) is covered without touching it.
--   3. site_admin_change_code(site, seen, new_code, reason): a System Admin (never a delegate) who also holds the right sites.edit_site_code (administer) -
--      granted to nobody by default and checked without the admin bypass of wf_actor_regions - with a reason and a step-up changes the Site ID. Refused when
--      an active site holds the new Site ID (duplicate_active_site, the site in extra); a Site ID held only by cancelled sites is allowed. One admin_overrides
--      row (kind site_code_change; reversing it is a second change) and one audit row site_code_changed. Records, tasks and documents link by the site's id
--      and are untouched; exports read the Site ID live.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Partial uniqueness: a cancelled site releases its Site ID
-- ---------------------------------------------------------------------------------------------------------------------
DROP INDEX public.sites_site_code_key;
CREATE UNIQUE INDEX sites_site_code_key ON public.sites (site_code) WHERE overall_status <> 'cancelled';

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The restore guard
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION site_uncancel_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE holder record;
BEGIN
  IF OLD.overall_status = 'cancelled' AND NEW.overall_status <> 'cancelled' THEN
    SELECT x.id, x.site_code, x.name, x.name_ar INTO holder FROM public.sites x
    WHERE x.id <> NEW.id AND x.overall_status <> 'cancelled' AND public.site_new_code(x.site_code) = public.site_new_code(NEW.site_code) LIMIT 1;
    IF FOUND THEN
      PERFORM public.wf_err('duplicate_active_site', jsonb_build_object('detail',
        'Another active site has this Site ID. Change the Site ID of the site being restored, or leave it cancelled.',
        'existing_id', holder.id, 'existing_code', holder.site_code, 'existing_name_en', holder.name, 'existing_name_ar', holder.name_ar));
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER z_site_uncancel_guard BEFORE UPDATE OF overall_status ON public.sites FOR EACH ROW EXECUTE FUNCTION site_uncancel_guard();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The duplicate becomes a warning when only cancelled sites hold the Site ID
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION site_new_clean(p_raw jsonb, p_draft uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE res jsonb := public.site_new_coords_required(public.site_new_clean_core(p_raw, p_draft));
  errs jsonb := coalesce(res -> 'errors', '[]'::jsonb); e jsonb; rest jsonb := '[]'::jsonb; dup boolean := false; code text;
BEGIN
  IF jsonb_array_length(errs) = 0 THEN
    RETURN jsonb_set(res, '{warnings}', coalesce(res -> 'warnings', '[]'::jsonb) || public.site_new_dup_warnings(res -> 'clean', p_draft));
  END IF;
  -- 1591: the Site ID duplicate is the only error and only cancelled sites hold it (no active site and no other waiting draft) -> the warning duplicate_cancelled, not a block
  FOREACH e IN ARRAY (SELECT coalesce(array_agg(x), '{}') FROM jsonb_array_elements(errs) x) LOOP
    IF e ->> 'field' = 'site_code' AND e ->> 'code' = 'duplicate' AND (e ->> 'message') LIKE 'This Site ID exists already.%' THEN dup := true; ELSE rest := rest || e; END IF;
  END LOOP;
  IF NOT dup OR jsonb_array_length(rest) > 0 THEN RETURN res; END IF;
  code := res -> 'clean' ->> 'site_code';
  IF code IS NULL OR code = ''
     OR EXISTS (SELECT 1 FROM public.sites s WHERE s.overall_status <> 'cancelled' AND public.site_new_code(s.site_code) = code)
     OR EXISTS (SELECT 1 FROM public.site_drafts d WHERE d.site_code = code AND d.status IN ('entry', 'in_approval') AND d.id IS DISTINCT FROM p_draft) THEN RETURN res; END IF;
  RETURN jsonb_set(jsonb_set(res, '{errors}', rest), '{warnings}', coalesce(res -> 'warnings', '[]'::jsonb)
    || public.site_new_err('site_code', 'duplicate_cancelled', 'A cancelled site with this Site ID exists. The Site ID can be used again.')
    || public.site_new_dup_warnings(res -> 'clean', p_draft));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The door
-- ---------------------------------------------------------------------------------------------------------------------
-- wf_actor_regions without the System Admin bypass: who holds the right directly (a profile assignment or a delegation).
-- NULL: every region; an empty array: nobody; else the regions. Used for rights that a System Admin must also be granted.
CREATE OR REPLACE FUNCTION wf_actor_regions_no_admin(p_module text, p_action "PermissionAction") RETURNS int[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); allr boolean; regs int[];
BEGIN
  IF a IS NULL THEN RETURN ARRAY[]::int[]; END IF;
  WITH act AS (
    SELECT ua.id, ua.all_regions FROM public.user_role_assignments ua
    WHERE ua.user_id = a AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
      AND EXISTS (SELECT 1 FROM public.user_role_assignment_profiles ap
                  JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                  JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = p_action
                  WHERE ap.assignment_id = ua.id AND (p_module = g.module_key OR p_module LIKE g.module_key || '.%')
                    AND (ua.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                                                   WHERE m.assignment_id = ua.id AND m.module_key = split_part(g.module_key, '.', 1))))
  ), del AS (
    SELECT d.id, d.all_regions FROM public.app_user_delegations(a) x(id) JOIN public.delegations d ON d.id = x.id
    WHERE public.deleg_covers(d.id, p_module, p_action)
  )
  SELECT EXISTS (SELECT 1 FROM act WHERE act.all_regions) OR EXISTS (SELECT 1 FROM del WHERE del.all_regions),
         coalesce((SELECT array_agg(DISTINCT q.r) FROM (
                     SELECT ar.region_id AS r FROM public.user_role_assignment_regions ar JOIN act ON act.id = ar.assignment_id
                     UNION SELECT dr.region_id FROM public.delegation_regions dr JOIN del ON del.id = dr.delegation_id) q), ARRAY[]::int[])
  INTO allr, regs;
  IF allr THEN RETURN NULL; END IF;
  RETURN regs;
END $$;

CREATE OR REPLACE FUNCTION site_admin_change_code(p_site uuid, p_seen timestamptz, p_new_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid; s public.sites%ROWTYPE; rs text; code text; holder record; oid uuid; r int[];
BEGIN
  actor := public.ao_require_admin();
  -- the right sites.edit_site_code, granted to nobody by default and required also of a System Admin (no admin bypass)
  r := public.wf_actor_regions_no_admin('sites.edit_site_code', 'administer');
  SELECT * INTO s FROM public.sites WHERE id = p_site FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_check(s.region_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
  END IF;
  IF NOT (r IS NULL OR s.region_id = ANY (r)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The right to change a Site ID is required (sites.edit_site_code). It is granted to nobody by default.'));
  END IF;
  IF p_seen IS NOT NULL AND s.updated_at IS DISTINCT FROM p_seen THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The site changed since you read it. Reload and try again.'));
  END IF;
  rs := public.ao_reason(p_reason);
  code := public.site_new_code(p_new_code);
  IF code = '' THEN PERFORM public.ao_fail('/new_code', 'required', 'The Site ID is required.'); END IF;
  IF code !~ '^[A-Z0-9]([A-Z0-9 ._/-]{0,38}[A-Z0-9])?$' THEN
    PERFORM public.ao_fail('/new_code', 'invalid', 'A Site ID uses Latin letters, digits, space, dot, dash, underscore or slash (for example TR001).');
  END IF;
  IF code = s.site_code THEN RETURN jsonb_build_object('changed', false, 'override_id', NULL, 'updated_at', s.updated_at); END IF;
  SELECT x.id, x.site_code, x.name, x.name_ar INTO holder FROM public.sites x
  WHERE x.id <> p_site AND x.overall_status <> 'cancelled' AND public.site_new_code(x.site_code) = code LIMIT 1;
  IF FOUND THEN
    PERFORM public.wf_err('duplicate_active_site', jsonb_build_object('detail', 'An active site has this Site ID.',
      'existing_id', holder.id, 'existing_code', holder.site_code, 'existing_name_en', holder.name, 'existing_name_ar', holder.name_ar));
  END IF;
  PERFORM public.ao_require_stepup();
  INSERT INTO public.admin_overrides (entity, site_id, kind, reason, before, after, acted_by)
  VALUES ('site', p_site, 'site_code_change', rs, jsonb_build_object('site_code', s.site_code), jsonb_build_object('site_code', code), actor)
  RETURNING id INTO oid;
  UPDATE public.sites SET site_code = code, updated_at = clock_timestamp() WHERE id = p_site;
  PERFORM public.log_audit_write('site_code_changed', 'site', p_site::text,
    jsonb_build_object('site_code', s.site_code),
    jsonb_build_object('site_code', code, 'override_id', oid, 'admin_override', true), rs, p_site, s.region_id, NULL, true);
  RETURN jsonb_build_object('changed', true, 'override_id', oid, 'updated_at', (SELECT x.updated_at FROM public.sites x WHERE x.id = p_site));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. site_cancel_impact (SC-1): what cancelling the site touches, for the warning on the Cancellation approval screen
-- ---------------------------------------------------------------------------------------------------------------------
-- Read only, SECURITY INVOKER like site_linked_records (0650): row-level security and the register visibility rule apply as for the lists.
-- Open tasks are the My Work states (open, entry, in_review, in_approval); open snags are not closed and not cancelled.
CREATE OR REPLACE FUNCTION site_cancel_impact(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  s public.sites%ROWTYPE; d record; regs int[]; n integer; out jsonb := '[]'::jsonb; open_tasks integer; open_snags integer;
BEGIN
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND OR NOT public.app_region_check(s.region_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
  END IF;
  SELECT count(*) INTO open_tasks FROM public.task_instances t WHERE t.site_id = p_site AND t.state IN ('open', 'entry', 'in_review', 'in_approval');
  SELECT count(*) INTO open_snags FROM public.snags g WHERE g.site_id = p_site AND g.status NOT IN ('closed', 'cancelled');
  FOR d IN SELECT g.register_key, g.name_en, g.name_ar FROM public.register_definitions g
            WHERE g.is_active AND g.enabled AND g.site_scoped ORDER BY g.sort_order, g.register_key LOOP
    regs := public.wf_actor_regions(d.register_key, 'view');
    SELECT count(*) INTO n FROM public.register_records r
     WHERE r.register_key = d.register_key AND r.site_id = p_site AND r.is_current AND r.state <> 'voided'
       AND public.app_region_read(r.is_global, r.region_id) AND (regs IS NULL OR r.is_global OR r.region_id = ANY (regs));
    IF n = 0 THEN CONTINUE; END IF;
    out := out || jsonb_build_array(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar, 'count', n));
  END LOOP;
  RETURN jsonb_build_object('site_id', s.id, 'site_code', s.site_code, 'overall_status', s.overall_status,
    'open_tasks', open_tasks, 'open_snags', open_snags, 'registers', out);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Ownership and execute rights: the door goes to sham_app, the rest stays with sham_definer
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_uncancel_guard()', 'site_new_clean(jsonb,uuid)', 'wf_actor_regions_no_admin(text,"PermissionAction")', 'site_admin_change_code(uuid,timestamptz,text,text)', 'site_cancel_impact(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION site_admin_change_code(uuid,timestamptz,text,text) TO sham_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION site_cancel_impact(uuid) TO sham_app';
  END IF;
END $$;
