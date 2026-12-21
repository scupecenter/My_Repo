-- 4385_pending_decisions: U-02 step 1, one read-only list of every request that waits for a decision. Additive. No table, no policy, no permission key.
-- Mirror: db/sql/4385_pending_decisions.sql (kept byte-identical to prisma/migrations/4385_pending_decisions/migration.sql).
--
-- pending_decisions(p_kinds, p_limit) returns one shape (kind, ref, title, requester, age, door) over the open rows of the request tables. It decides nothing.
-- Each kind is read through the door that already exists for it, so the gate is the one that door has today: a kind the gate denies (insufficient_privilege or the
-- door's own RAISE EXCEPTION) is skipped. Any other failure is not hidden: RAISE WARNING with the kind, SQLERRM and SQLSTATE, plus one row with unavailable = true
-- for that kind, so the screen shows "source unavailable". `total` is the true count of the kind's open rows (not capped by p_limit), repeated on each row. The decision itself still goes through the kind's own door (the screen named in `door`).
--   email_change          idm_email_change_list('pending')        (users.edit, global)
--   phone_change          idm_phone_change_list('pending')        (users.edit, global)
--   access_request        access_requests_list('open')            (permission_profiles.edit)
--   structure_proposal    admin_structure_proposals_json(NULL, 'pending')   (fields, admin)
--   link_trigger          link_trigger_proposals_json('open')     (settings admin or an entry holder of the target row)
--   data_reset            data_reset_require_admin(false), then status = 'requested' (System Admin, own session)
--   site_draft            status = 'in_approval', not from a batch, site_new_may('approve') and site_new_holds('approve') of its region (as site_draft_decide)
--   library_form_template lib_require_config(), then status = 'draft' (document_types admin, as lib_form_template_approve)
-- Import batches are left out here and are not added by the API (their holders are per row); the import_intake kind arrives with #2119 in migration 4530. Task delay periods have no pending state (a period is added or voided), so
-- they are not a kind. p_limit caps each kind (1 to 200, default 100).
CREATE OR REPLACE FUNCTION pending_decisions(p_kinds text[] DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS TABLE (
  kind text, ref uuid, title text, requester_id uuid, requester_name text, requested_at timestamptz, door text, total bigint, unavailable boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim integer := greatest(1, least(coalesce(p_limit, 100), 200)); j jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;

  IF p_kinds IS NULL OR 'email_change' = ANY (p_kinds) THEN
    BEGIN
      RETURN QUERY SELECT 'email_change'::text, r.id, r.new_email, r.user_id, r.display_name, r.requested_at, '/admin/users'::text, count(*) OVER ()::bigint, false
        FROM public.idm_email_change_list('pending') r ORDER BY r.requested_at LIMIT lim;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'email_change', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'email_change'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;

  IF p_kinds IS NULL OR 'phone_change' = ANY (p_kinds) THEN
    BEGIN
      RETURN QUERY SELECT 'phone_change'::text, r.id, coalesce(r.new_phone, ''), r.user_id, r.display_name, r.requested_at, '/admin/users'::text, count(*) OVER ()::bigint, false
        FROM public.idm_phone_change_list('pending') r ORDER BY r.requested_at LIMIT lim;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'phone_change', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'phone_change'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;

  IF p_kinds IS NULL OR 'access_request' = ANY (p_kinds) THEN
    BEGIN
      RETURN QUERY SELECT 'access_request'::text, r.id, r.area || coalesce(' / ' || r.module_key, ''), r.user_id, r.user_name, r.created_at, '/admin/profiles'::text, count(*) OVER ()::bigint, false
        FROM public.access_requests_list('open') r ORDER BY r.created_at LIMIT lim;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'access_request', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'access_request'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;

  IF p_kinds IS NULL OR 'structure_proposal' = ANY (p_kinds) THEN
    BEGIN
      j := public.admin_structure_proposals_json(NULL, 'pending');
      RETURN QUERY SELECT 'structure_proposal'::text, (i ->> 'id')::uuid, i ->> 'register_key', nullif(i #>> '{submitted_by,id}', '')::uuid, i #>> '{submitted_by,display_name}',
          (i ->> 'submitted_at')::timestamptz, '/admin/settings/registers/structure'::text, count(*) OVER ()::bigint, false
        FROM jsonb_array_elements(coalesce(j -> 'items', '[]'::jsonb)) i ORDER BY (i ->> 'submitted_at')::timestamptz LIMIT lim;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'structure_proposal', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'structure_proposal'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;

  IF p_kinds IS NULL OR 'link_trigger' = ANY (p_kinds) THEN
    BEGIN
      j := public.link_trigger_proposals_json('open');
      RETURN QUERY SELECT 'link_trigger'::text, (i ->> 'id')::uuid, (i ->> 'target_register') || '.' || (i ->> 'target_field') || ': ' || coalesce(i ->> 'before', '') || ' > ' || coalesce(i ->> 'after', ''),
          NULL::uuid, NULL::text, (i ->> 'created_at')::timestamptz, '/link-proposals'::text, count(*) OVER ()::bigint, false
        FROM jsonb_array_elements(coalesce(j, '[]'::jsonb)) i ORDER BY (i ->> 'created_at')::timestamptz LIMIT lim;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'link_trigger', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'link_trigger'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;

  IF p_kinds IS NULL OR 'data_reset' = ANY (p_kinds) THEN
    BEGIN
      PERFORM public.data_reset_require_admin(false);
      RETURN QUERY SELECT 'data_reset'::text, q.id, left(q.request_reason, 200), q.requested_by, u.display_name, q.requested_at, '/admin/settings/data/reset'::text, count(*) OVER ()::bigint, false
        FROM public.data_reset_requests q LEFT JOIN public.users u ON u.id = q.requested_by
        WHERE q.status = 'requested' AND q.expires_at > clock_timestamp() ORDER BY q.requested_at LIMIT lim;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'data_reset', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'data_reset'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;

  IF p_kinds IS NULL OR 'site_draft' = ANY (p_kinds) THEN
    BEGIN
      RETURN QUERY SELECT 'site_draft'::text, d.id, d.site_code, d.submitted_by, u.display_name, coalesce(d.submitted_at, d.updated_at), '/sites/new/' || d.id::text, count(*) OVER ()::bigint, false
        FROM public.site_drafts d LEFT JOIN public.users u ON u.id = d.submitted_by
        WHERE d.status = 'in_approval' AND d.batch_id IS NULL AND public.site_new_may('approve', d.region_id) AND public.site_new_holds(d.region_id, 'approve')
        ORDER BY coalesce(d.submitted_at, d.updated_at) LIMIT lim;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'site_draft', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'site_draft'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;

  IF p_kinds IS NULL OR 'library_form_template' = ANY (p_kinds) THEN
    BEGIN
      PERFORM public.lib_require_config();
      RETURN QUERY SELECT 'library_form_template'::text, t.id, t.code || ' v' || t.version::text || ' ' || t.name_en, t.created_by, u.display_name, t.created_at, '/library/forms'::text, count(*) OVER ()::bigint, false
        FROM public.library_form_templates t LEFT JOIN public.users u ON u.id = t.created_by
        WHERE t.status = 'draft' ORDER BY t.created_at LIMIT lim;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'library_form_template', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'library_form_template'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION pending_decisions(text[], integer) OWNER TO pmis_definer;
  -- The identity doors are owned by pmis_identity_owner with EXECUTE for pmis_app only; pending_decisions runs as
  -- pmis_definer, so without this grant its email_change/phone_change reads are refused (42501) and silently skipped.
  GRANT EXECUTE ON FUNCTION public.idm_email_change_list(text), public.idm_phone_change_list(text) TO pmis_definer;
  REVOKE ALL ON FUNCTION pending_decisions(text[], integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION pending_decisions(text[], integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pending_decisions(text[], integer) TO pmis_app;
  END IF;
END $$;
