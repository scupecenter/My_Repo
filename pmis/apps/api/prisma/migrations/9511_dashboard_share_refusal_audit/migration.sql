-- 9511_dashboard_share_refusal_audit (audit accuracy): the refusal audit row of a dashboard share link now survives.
--   dashboard_share_resolve (0560, 9509) wrote dashboard_share_refused and then raised wf 'gone'. The API door (DashboardSharesService.door) rolls back to its
--   savepoint on that error, so the row was rolled back with it and refusals were never kept. Now the function returns { gone: true } after the audit insert and
--   the service throws the same 410 (code gone, same detail), committing the request. The once per link per minute dedupe of 9509 is unchanged.
--   Same signature, owner and ACL (CREATE OR REPLACE). Depends on 9509 (this body is its body with the refusal returned).
-- Mirror: db/sql/9511_dashboard_share_refusal_audit.sql (byte-identical to prisma/migrations/9511_dashboard_share_refusal_audit/migration.sql).

CREATE OR REPLACE FUNCTION dashboard_share_resolve(p_token text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor();
  r dashboard_share_links%ROWTYPE;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  SELECT * INTO r FROM dashboard_share_links WHERE token = p_token;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.revoked_at IS NOT NULL OR (r.expires_at IS NOT NULL AND r.expires_at <= now()) THEN
    -- A refusal is audited at most once per link per minute (9509).
    IF NOT EXISTS (SELECT 1 FROM public.audit_log a WHERE a.action = 'dashboard_share_refused' AND a.entity_type = 'dashboard_share_link'
                     AND a.entity_id = r.id::text AND a.at > now() - interval '1 minute') THEN
      PERFORM public.idm_audit('dashboard_share_refused', 'dashboard_share_link', r.id::text, NULL,
        jsonb_build_object('reason', CASE WHEN r.revoked_at IS NOT NULL THEN 'revoked' ELSE 'expired' END), NULL);
    END IF;
    -- 9511: the refusal is returned, not raised, so the audit row above is kept (the API door rolls back to its savepoint on an error, which took the row with it).
    -- DashboardSharesService turns { gone: true } into the same 410 as before.
    RETURN jsonb_build_object('gone', true);
  END IF;
  UPDATE dashboard_share_links SET open_count = open_count + 1, last_opened_at = now() WHERE id = r.id;
  -- 9509: an open is audited at most once per link per 5 minutes (open_count above still counts every open).
  IF NOT EXISTS (SELECT 1 FROM public.audit_log a WHERE a.action = 'dashboard_share_opened' AND a.entity_type = 'dashboard_share_link'
                   AND a.entity_id = r.id::text AND a.at > now() - interval '5 minutes') THEN
    PERFORM public.idm_audit('dashboard_share_opened', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('label', r.label), NULL);
  END IF;
  RETURN jsonb_build_object('id', r.id, 'label', r.label, 'params', r.params, 'expires_at', r.expires_at,
    'created_by', (SELECT display_name FROM users WHERE id = r.created_by));
END $$;
