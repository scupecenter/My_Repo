-- 12841_warranty_ensure: AUTO-10 one warranty door on carrier #4449.
-- warranty_ensure(p jsonb) is the single creator/linker of warranty_dlp
-- records: advisory lock per site+kind, search by handover_batch_id, then
-- as_built_record_id, then site+kind (current, non-voided), link missing
-- ids/dates without overwriting, else create one record. The chain
-- as_built_approved branch now calls it (it used to search only by
-- as_built_record_id, so a finalize-created warranty was duplicated);
-- the #4481 finalize path calls it through the 12842 trigger when this
-- carrier has landed. A partial unique index on site+kind for SiteDlp is
-- created only when no duplicates exist; with duplicates the lock still
-- serialises creators and the audit row names the duplicate count --
-- user data is never voided automatically.
-- Byte order runs 12841 before 999996 on a fresh install: guarded body,
-- same final doors appended to 999996.
-- Mirror: db/sql/12841_warranty_ensure.sql (byte-identical).
DO $b12841$ BEGIN
  IF to_regclass('public.register_records') IS NULL OR to_regclass('public.register_definitions') IS NULL OR to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $b12841body$
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.warranty_ensure(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d public.register_definitions%ROWTYPE;
  kind text := coalesce(nullif(btrim(p ->> 'warranty_kind'), ''), 'SiteDlp');
  site uuid := nullif(p ->> 'site_id', '')::uuid;
  r public.register_records%ROWTYPE;
  eid uuid; rid uuid; who uuid; created boolean := false;
  months int := least(greatest(coalesce((p ->> 'months')::int, 12), 1), 240);
  start_d date := coalesce(nullif(p ->> 'start_date', '')::date, public.cal_today());
BEGIN
  -- grant-gate: internal door; granted to the app role only so the
  -- finalize trigger and chain handlers (definer) and an admin retry can
  -- call it; it creates no record outside warranty_dlp.
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'warranty_dlp' AND is_active AND enabled;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('entity_id', NULL, 'created', false,
      'reason', 'register_unavailable', 'can_execute', false);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(
    'warranty-ensure:' || coalesce(site::text, 'global') || ':' || kind));
  SELECT * INTO r FROM public.register_records x
   WHERE x.register_key = 'warranty_dlp' AND x.state <> 'voided' AND x.is_current
     AND coalesce(x.data ->> 'warranty_kind', 'SiteDlp') = kind
     AND ((nullif(p ->> 'handover_batch_id', '') IS NOT NULL
           AND x.data ->> 'handover_batch_id' = p ->> 'handover_batch_id')
       OR (nullif(p ->> 'as_built_record_id', '') IS NOT NULL
           AND x.data ->> 'as_built_record_id' = p ->> 'as_built_record_id')
       OR (site IS NOT NULL AND x.site_id = site))
   ORDER BY (nullif(p ->> 'handover_batch_id', '') IS NOT NULL
             AND x.data ->> 'handover_batch_id' = p ->> 'handover_batch_id') DESC,
            (nullif(p ->> 'as_built_record_id', '') IS NOT NULL
             AND x.data ->> 'as_built_record_id' = p ->> 'as_built_record_id') DESC,
            x.created_at, x.entity_id
   LIMIT 1 FOR UPDATE;
  IF r.id IS NOT NULL THEN
    UPDATE public.register_records
       SET data = coalesce(data, '{}'::jsonb)
             || jsonb_build_object('warranty_kind', kind)
             || CASE WHEN coalesce(data ->> 'handover_batch_id', '') = ''
                          AND nullif(p ->> 'handover_batch_id', '') IS NOT NULL
                     THEN jsonb_build_object('handover_batch_id', p ->> 'handover_batch_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'as_built_record_id', '') = ''
                          AND nullif(p ->> 'as_built_record_id', '') IS NOT NULL
                     THEN jsonb_build_object('as_built_record_id', p ->> 'as_built_record_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'readiness_record_id', '') = ''
                          AND nullif(p ->> 'readiness_record_id', '') IS NOT NULL
                     THEN jsonb_build_object('readiness_record_id', p ->> 'readiness_record_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'start_date', '') = ''
                     THEN jsonb_build_object('start_date', start_d::text,
                            'start_basis', coalesce(nullif(p ->> 'start_basis', ''), 'PAC'),
                            'months', months,
                            'end_date', coalesce(nullif(p ->> 'end_date', ''),
                              (start_d + make_interval(months => months))::date::text))
                     ELSE '{}'::jsonb END,
           updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    RETURN jsonb_build_object('entity_id', r.entity_id, 'record_id', r.id,
      'created', false, 'linked', true, 'warranty_kind', kind,
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, site_id, region_id, is_global, is_current, state,
     current_level, levels_required, data, custom, created_by, approved_by,
     approved_at, level_opened_at, source)
  VALUES (eid, 'warranty_dlp', site, nullif(p ->> 'region_id', '')::int,
     site IS NULL, true,
     CASE WHEN p ->> 'state' = 'approved' THEN 'approved' ELSE 'entry' END,
     1, d.approval_levels,
     jsonb_build_object('warranty_kind', kind,
       'start_basis', coalesce(nullif(p ->> 'start_basis', ''), 'PAC'),
       'start_date', start_d::text, 'months', months,
       'end_date', coalesce(nullif(p ->> 'end_date', ''),
         (start_d + make_interval(months => months))::date::text),
       'claim_status', coalesce(nullif(p ->> 'claim_status', ''), 'None'),
       'handover_batch_id', nullif(p ->> 'handover_batch_id', ''),
       'as_built_record_id', nullif(p ->> 'as_built_record_id', ''),
       'readiness_record_id', nullif(p ->> 'readiness_record_id', ''),
       'remark', coalesce(p ->> 'remark', '')),
     jsonb_build_object('warranty_ensure', jsonb_build_object(
       'source', coalesce(p ->> 'source', 'warranty_ensure'),
       'generated_at', now())),
     who,
     CASE WHEN p ->> 'state' = 'approved' THEN who END,
     CASE WHEN p ->> 'state' = 'approved' THEN now() END,
     now(), 'automation')
  RETURNING id INTO rid;
  created := true;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, $3, false, false)'
      USING rid, who, CASE WHEN p ->> 'state' = 'approved' THEN 'approved' ELSE 'entry' END;
  END IF;
  IF to_regprocedure('public.reg_audit(text,uuid,jsonb,jsonb,text)') IS NOT NULL
     AND to_regprocedure('public.reg_snap(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_audit(''register_record_create'', $1, NULL, public.reg_snap($1), NULL)'
      USING rid;
  END IF;
  RETURN jsonb_build_object('entity_id', eid, 'record_id', rid,
    'created', created, 'linked', false, 'warranty_kind', kind,
    'can_execute', false);
END $$;

-- One SiteDlp warranty per site, enforced when the data already allows
-- it. Duplicates are reported, never voided by a migration.
DO $$ DECLARE dup int;
BEGIN
  SELECT count(*) INTO dup FROM (
    SELECT site_id FROM public.register_records
     WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
       AND site_id IS NOT NULL
       AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp'
     GROUP BY site_id HAVING count(*) > 1) x;
  IF dup = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS warranty_dlp_site_kind_uq
      ON public.register_records (site_id, coalesce(data ->> 'warranty_kind', 'SiteDlp'))
      WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
        AND site_id IS NOT NULL
        AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp';
  ELSE
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('warranty_ensure_duplicates', 'register_record', NULL,
      jsonb_build_object('duplicate_sites', dup, 'can_execute', false),
      'AUTO-10 (12841): SiteDlp duplicates exist; unique index skipped, advisory lock only until an admin dedupes.');
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.warranty_ensure(jsonb) OWNER TO sham_definer';
  END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION public.warranty_ensure(jsonb) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.warranty_ensure(jsonb) TO sham_app';
  END IF;
END $$;

-- Chain branch replacement (extracted 999996 body, warranty branch only
-- changed to the one door).
CREATE OR REPLACE FUNCTION public.chain_handover_step(p_event text, p_subject jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.chain_settings(); hc jsonb := cfg -> 'handover_chain';
  src public.register_records%ROWTYPE; child uuid; existing uuid; start_d date;
  reasons text[] := ARRAY[]::text[]; months int;
  linked_handover uuid; readiness_id text; esc jsonb; wres jsonb;
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (hc ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('status', 'skipped', 'skipped', 'handover_chain_off');
  END IF;
  SELECT * INTO src FROM public.register_records
   WHERE entity_id = (p_subject ->> 'record_id')::uuid AND is_current AND state <> 'voided'
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND OR src.site_id IS NULL THEN
    RETURN jsonb_build_object('status', 'done', 'skipped', 'source_missing');
  END IF;

  IF p_event = 'handover_approved' AND src.register_key = 'readiness_handover' THEN
    IF NOT (hc ->> 'generate_as_built_on_handover_approved')::boolean THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_as_built_off');
    END IF;
    IF src.state <> 'approved' THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'handover_not_approved');
    END IF;
    -- Handover gate (folded #4446): required dates, N/A reason, and no
    -- open critical NCR for the site. A failed gate generates nothing;
    -- it is audited + escalated with the reasons and the approval
    -- itself is never blocked.
    IF (hc ->> 'handover_requires_om_acceptance')::boolean
       AND coalesce(src.data ->> 'om_acceptance_date', '') = '' THEN
      reasons := reasons || ARRAY['om_acceptance_date_missing'];
    END IF;
    IF (hc ->> 'handover_requires_hoto')::boolean
       AND coalesce(src.data ->> 'hoto_package_actual_date', '') = '' THEN
      reasons := reasons || ARRAY['hoto_package_date_missing'];
    END IF;
    IF lower(coalesce(src.data ->> 'om_checklist', '')) = 'n/a'
       AND btrim(coalesce(src.data ->> 'na_reason', '')) = '' THEN
      reasons := reasons || ARRAY['om_na_reason_missing'];
    END IF;
    IF coalesce((hc ->> 'block_on_open_critical_ncr')::boolean, true)
       AND EXISTS (SELECT 1 FROM public.register_records q
                    WHERE q.register_key = 'quality' AND q.record_type = 'ncr'
                      AND q.site_id = src.site_id AND q.state <> 'voided'
                      AND lower(coalesce(q.data ->> 'severity', '')) = 'critical'
                      AND lower(coalesce(q.data ->> 'ncr_status', 'open'))
                            NOT IN ('closed', 'verified', 'cancelled')
                      AND NOT EXISTS (SELECT 1 FROM public.register_records n
                                       WHERE n.entity_id = q.entity_id
                                         AND n.version_no > q.version_no)) THEN
      reasons := reasons || ARRAY['open_critical_ncr'];
    END IF;
    IF cardinality(reasons) > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('handover_chain_blocked', 'register_record', src.entity_id::text,
              jsonb_build_object('register_key', src.register_key,
                'site_id', src.site_id, 'reasons', to_jsonb(reasons),
                'can_execute', false),
              'Handover gate refused As-Built generation (migration 999996).');
      PERFORM public.chain_escalate('handover_chain', p_subject,
        'As-Built was not generated: the Handover gate refused (' ||
          array_to_string(reasons, ', ') || ').',
        ARRAY[src.created_by]);
      RETURN jsonb_build_object('status', 'blocked', 'blocked', 'handover_gate',
        'reasons', to_jsonb(reasons));
    END IF;
    SELECT r.entity_id INTO existing FROM public.register_records r
     WHERE r.register_key = 'as_built' AND r.site_id = src.site_id AND r.state <> 'voided'
       AND (r.data ->> 'readiness_record_id' = src.entity_id::text
            OR src.data ->> 'as_built_id' = r.entity_id::text)
     ORDER BY r.is_current DESC, r.version_no DESC, r.created_at, r.entity_id LIMIT 1;
    IF existing IS NULL THEN
      -- Reuse/link the one-per-site As-Built record (folded #4446).
      SELECT r.entity_id INTO existing FROM public.register_records r
       WHERE r.register_key = 'as_built' AND r.site_id = src.site_id
         AND r.state <> 'voided' AND r.is_current
       ORDER BY r.created_at, r.entity_id LIMIT 1;
    END IF;
    IF existing IS NOT NULL THEN
      -- Provenance on the pre-existing path too: stamp the handover
      -- link when it is missing (never overwrite an existing link).
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb)
                    || jsonb_build_object('readiness_record_id', src.entity_id::text),
             updated_at = now()
       WHERE entity_id = existing AND is_current AND state <> 'voided'
         AND coalesce(data ->> 'readiness_record_id', '') = '';
    END IF;
    child := coalesce(existing, public.chain_ensure_record('as_built', src.site_id, src.region_id,
      jsonb_build_object('readiness_record_id', src.entity_id::text),
      'handover:' || src.entity_id::text || ':as_built', src.entity_id));
    PERFORM public.chain_link(src.entity_id, child, 'readiness_handover->as_built');
    RETURN jsonb_build_object('status', 'done', 'as_built_entity_id', child,
      'created', existing IS NULL);

  ELSIF p_event = 'as_built_approved' AND src.register_key = 'as_built' THEN
    IF NOT (hc ->> 'generate_warranty_on_as_built_approved')::boolean THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_warranty_off');
    END IF;
    IF src.state <> 'approved' THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'as_built_not_approved');
    END IF;
    IF (hc ->> 'require_handover_complete_before_warranty')::boolean
       AND NOT public.chain_handover_complete(src.site_id, hc) THEN
      esc := public.chain_escalate('handover_chain', p_subject,
        'Warranty/DLP was not opened: Readiness/Handover for this site is incomplete (approved record with O&M acceptance and HOTO dates is required by the chain settings).',
        ARRAY[src.created_by]);
      RETURN jsonb_build_object('status', 'blocked', 'blocked', 'handover_incomplete',
        'reason', esc ->> 'reason');
    END IF;
    existing := NULL; -- AUTO-10: warranty_ensure searches batch/as-built/site+kind
    -- Deterministic handover for start_date/provenance: the handover
    -- linked to this As-Built first, then the latest approved one.
    SELECT r.entity_id,
           coalesce(
             CASE WHEN coalesce(r.data ->> 'om_acceptance_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  THEN (r.data ->> 'om_acceptance_date')::date END,
             CASE WHEN coalesce(r.data ->> 'hoto_package_actual_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  THEN (r.data ->> 'hoto_package_actual_date')::date END)
      INTO linked_handover, start_d FROM public.register_records r
     WHERE r.register_key = 'readiness_handover' AND r.site_id = src.site_id
       AND r.is_current AND r.state = 'approved'
     ORDER BY (r.entity_id::text = coalesce(src.data ->> 'readiness_record_id', '')
               OR coalesce(r.data ->> 'as_built_id', '') = src.entity_id::text) DESC,
              r.approved_at DESC NULLS LAST, r.created_at, r.entity_id
     LIMIT 1;
    start_d := coalesce(start_d, src.approved_at::date, public.cal_today());
    readiness_id := coalesce(nullif(src.data ->> 'readiness_record_id', ''),
                             linked_handover::text);
    IF readiness_id IS NOT NULL THEN
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb)
                    || jsonb_build_object('readiness_record_id', readiness_id),
             updated_at = now()
       WHERE entity_id = src.entity_id AND is_current
         AND coalesce(data ->> 'readiness_record_id', '') = '';
    END IF;
    months := least(greatest(coalesce((hc ->> 'warranty_months')::int, 12), 1), 240);
    wres := public.warranty_ensure(jsonb_build_object(
      'site_id', src.site_id, 'region_id', src.region_id,
      'warranty_kind', 'SiteDlp',
      'as_built_record_id', src.entity_id::text,
      'readiness_record_id', readiness_id,
      'start_basis', hc ->> 'warranty_start_basis',
      'start_date', start_d::text, 'months', months,
      'end_date', (start_d + make_interval(months => months))::date::text,
      'claim_status', 'None', 'state', 'entry',
      'remark', 'Generated from the approved As-Built record (handover chain 999996).',
      'source', 'handover_chain'));
    child := (wres ->> 'entity_id')::uuid;
    PERFORM public.chain_link(src.entity_id, child, 'as_built->warranty_dlp');
    RETURN jsonb_build_object('status', 'done', 'warranty_entity_id', child,
      'created', coalesce((wres ->> 'created')::boolean, false));

  ELSIF p_event IN ('warranty_approved', 'dlp_closed') AND src.register_key = 'warranty_dlp' THEN
    IF p_event = 'warranty_approved'
       AND NOT (hc ->> 'generate_lessons_on_warranty_approved')::boolean
       AND NOT coalesce((hc ->> 'lessons_mandatory')::boolean, true) THEN
      -- Mandatory lessons (folded #4446): while lessons_mandatory is on,
      -- generate_lessons_on_warranty_approved=false cannot switch the
      -- draft off.
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_lessons_off');
    END IF;
    IF p_event = 'dlp_closed'
       AND NOT (hc ->> 'generate_lessons_on_dlp_close')::boolean THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_lessons_on_close_off');
    END IF;
    SELECT r.entity_id INTO existing FROM public.register_records r
     WHERE r.register_key = 'lessons_learned' AND r.site_id = src.site_id AND r.state <> 'voided'
       AND r.data ->> 'warranty_record_id' = src.entity_id::text
     ORDER BY r.is_current DESC, r.version_no DESC, r.created_at, r.entity_id LIMIT 1;
    -- Provenance: warranty link first, then the As-Built link, then
    -- the site handover (linked to that As-Built first, latest
    -- approved next) when the warranty carries no readiness link.
    readiness_id := nullif(src.data ->> 'readiness_record_id', '');
    IF readiness_id IS NULL AND coalesce(src.data ->> 'as_built_record_id', '') <> '' THEN
      SELECT nullif(r.data ->> 'readiness_record_id', '') INTO readiness_id
        FROM public.register_records r
       WHERE r.entity_id::text = src.data ->> 'as_built_record_id'
         AND r.register_key = 'as_built' AND r.state <> 'voided'
       ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1;
    END IF;
    IF readiness_id IS NULL THEN
      SELECT r.entity_id::text INTO readiness_id FROM public.register_records r
       WHERE r.register_key = 'readiness_handover' AND r.site_id = src.site_id
         AND r.is_current AND r.state = 'approved'
       ORDER BY (coalesce(r.data ->> 'as_built_id', '')
                   = coalesce(src.data ->> 'as_built_record_id', '')) DESC,
                r.approved_at DESC NULLS LAST, r.created_at, r.entity_id
       LIMIT 1;
    END IF;
    IF readiness_id IS NOT NULL THEN
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb)
                    || jsonb_build_object('readiness_record_id', readiness_id),
             updated_at = now()
       WHERE entity_id = src.entity_id AND is_current
         AND coalesce(data ->> 'readiness_record_id', '') = '';
    END IF;
    IF existing IS NOT NULL THEN
      UPDATE public.register_records
         SET data = jsonb_build_object('warranty_record_id', src.entity_id::text,
                      'readiness_record_id', readiness_id)
                    || coalesce(data, '{}'::jsonb),
             updated_at = now()
       WHERE entity_id = existing AND is_current AND state <> 'voided';
    END IF;
    child := coalesce(existing, public.chain_ensure_record('lessons_learned', src.site_id, src.region_id,
      jsonb_build_object('lesson_date', public.cal_today()::text,
        'title', 'Lessons from handover, as-built and warranty/DLP',
        'category', 'Quality',
        'source', 'handover_chain',
        'description', 'Mandatory lessons draft generated when the Warranty/DLP record was approved; complete what happened, the lesson and the recommendation before approval.',
        'lesson', 'To be completed by the lesson owner.',
        'warranty_record_id', src.entity_id::text,
        'readiness_record_id', readiness_id),
      'warranty:' || src.entity_id::text || ':lessons_learned', src.entity_id));
    PERFORM public.chain_link(src.entity_id, child, 'warranty_dlp->lessons_learned');
    RETURN jsonb_build_object('status', 'done', 'lessons_entity_id', child,
      'created', existing IS NULL);
  END IF;
  RETURN jsonb_build_object('status', 'done', 'skipped', 'unknown_step');
END $$;

$b12841body$;
END $b12841$;
