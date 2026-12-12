-- 9509_dashboard_share_resolve_limits (tighten only): rate limit and audit dedupe for opening a dashboard share link (SEC-SHARE-RESOLVE-RATE-LIMIT).
--   1. Two limits join Settings > Security > Limits (setting ops.limits, group rates): dashboard_share.resolve_per_ip_per_min (default 30) and
--      dashboard_share.resolve_per_token_per_min (default 10), 0 = no limit, range 0 to 600. The API enforces them with the existing limiter (rl_hit)
--      before the door runs, so an over-limit open answers 429 and writes no audit row.
--   2. dashboard_share_resolve (0560): dashboard_share_opened is written at most once per link per 5 minutes, dashboard_share_refused at most once per
--      link per minute. open_count and last_opened_at still count every open. Same signature, owner and ACL (CREATE OR REPLACE).
-- ops_limits_catalogue() is an accumulating function, so it is patched in place (the 1406 pattern), never rebuilt. Idempotent.
-- Mirror: db/sql/9509_dashboard_share_resolve_limits.sql (byte-identical to prisma/migrations/9509_dashboard_share_resolve_limits/migration.sql).

DO $$
DECLARE
  d text;
  e text := E'),\n    jsonb_build_object(''key'', ''dashboard_share.resolve_per_ip_per_min'', ''group'', ''rates'', ''unit'', ''per_minute'', ''default'', 30, ''min'', 0, ''max'', 600),\n    jsonb_build_object(''key'', ''dashboard_share.resolve_per_token_per_min'', ''group'', ''rates'', ''unit'', ''per_minute'', ''default'', 10, ''min'', 0, ''max'', 600))';
  d2 text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('dashboard_share.resolve_per_ip_per_min' IN d) > 0 THEN RETURN; END IF;
  -- The list ends with `))` just before the closing dollar quote, whichever migration added the last entry.
  d2 := regexp_replace(d, '\)\)(\s*\$function\$\s*)$', e || '\1');
  IF d2 = d THEN RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found'; END IF;
  EXECUTE d2;
END $$;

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
    -- 9509: a refusal is audited at most once per link per minute.
    IF NOT EXISTS (SELECT 1 FROM public.audit_log a WHERE a.action = 'dashboard_share_refused' AND a.entity_type = 'dashboard_share_link'
                     AND a.entity_id = r.id::text AND a.at > now() - interval '1 minute') THEN
      PERFORM public.idm_audit('dashboard_share_refused', 'dashboard_share_link', r.id::text, NULL,
        jsonb_build_object('reason', CASE WHEN r.revoked_at IS NOT NULL THEN 'revoked' ELSE 'expired' END), NULL);
    END IF;
    PERFORM public.wf_err('gone');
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
