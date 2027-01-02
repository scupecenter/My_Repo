-- 202701021418_m365_connection_delete: complete SharePoint/OneDrive delete from the
-- screen (package 15). Mirrors: apps/api/prisma/migrations/
-- 202701021418_m365_connection_delete/migration.sql and db/sql/202701021418_m365_connection_delete.sql
-- (byte-identical). The settings save already wiped config and the sealed
-- secret and switched the kind off; this door removes everything that could
-- revive or leak the old connection: record links, sync state, OAuth states,
-- connection tests and the pending decision queue. File-event history and
-- the audit row stay, exactly like the channel delete (12742).
CREATE OR REPLACE FUNCTION public.m365_connection_delete(p_kind text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE links integer := 0; synced integer := 0; queued integer := 0;
BEGIN
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind NOT IN ('sharepoint', 'onedrive') THEN
    PERFORM public.wf_err('not_found');
  END IF;
  DELETE FROM public.m365_decision_queue WHERE kind = p_kind AND status = 'pending';
  GET DIAGNOSTICS queued = ROW_COUNT;
  DELETE FROM public.m365_file_links WHERE kind = p_kind;
  GET DIAGNOSTICS links = ROW_COUNT;
  DELETE FROM public.m365_sync_state WHERE kind = p_kind;
  GET DIAGNOSTICS synced = ROW_COUNT;
  DELETE FROM public.m365_oauth_states WHERE kind = p_kind;
  DELETE FROM public.m365_connection_tests WHERE kind = p_kind;
  PERFORM public.log_audit_write('m365_connection_delete', 'ext_integration', p_kind,
    jsonb_build_object('kind', p_kind),
    jsonb_build_object('deleted', true, 'links', links, 'sync_state', synced,
      'pending_decisions', queued),
    btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'kind', p_kind, 'links', links,
    'sync_state', synced, 'pending_decisions', queued);
END $$;

DO $$ BEGIN
  IF to_regprocedure('public.m365_connection_delete(text,text)') IS NOT NULL THEN
    EXECUTE 'ALTER FUNCTION public.m365_connection_delete(text,text) OWNER TO sham_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION public.m365_connection_delete(text,text) FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.m365_connection_delete(text,text) TO sham_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE 'GRANT EXECUTE ON FUNCTION public.m365_connection_delete(text,text) TO sham_app';
    END IF;
  END IF;
END $$;
