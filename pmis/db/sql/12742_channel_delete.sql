-- 12742_channel_delete: complete channel delete from the screen (package 16).
-- Mirror: apps/api/prisma/migrations/12742_channel_delete/migration.sql (byte-identical).
-- Deleting a channel removes its configuration row and sealed secret, cancels its
-- queued deliveries (dead-letter, never sent) and archives its destinations;
-- historical deliveries and audit stay. Built-in channels are reset to the OFF
-- empty row so they can be configured again; custom channels are removed.
DO $$ BEGIN
  IF to_regclass('public.outbound_channels') IS NULL THEN
    RAISE NOTICE '12742: outbound_channels absent; late binding applies';
    RETURN;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_outbound_channel(p_key text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_channels; cancelled integer := 0; archived integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_key = 'mock' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/key', 'invalid', 'The mock test channel cannot be deleted.'))));
  END IF;
  UPDATE public.outbound_deliveries
     SET status = 'dead', last_error = 'channel deleted', held_since = NULL
   WHERE channel = p_key AND status = 'queued';
  GET DIAGNOSTICS cancelled = ROW_COUNT;
  UPDATE public.outbound_destinations
     SET archived_at = now()
   WHERE kind = p_key AND archived_at IS NULL;
  GET DIAGNOSTICS archived = ROW_COUNT;
  IF p_key LIKE 'custom\_%' THEN
    DELETE FROM public.outbound_channels WHERE channel = p_key;
  ELSE
    UPDATE public.outbound_channels
       SET enabled = false, provider = 'default', definition = '{}'::jsonb, sender = '',
           secret_enc = NULL, templates = '{}'::jsonb, max_attempts = 3,
           backoff_minutes = '{1,5,30}'::integer[], version = version + 1,
           updated_at = clock_timestamp(), updated_by = public.app_actor()
     WHERE channel = p_key;
    BEGIN
      UPDATE public.outbound_channels
         SET last_test_status = NULL, last_test_at = NULL,
             last_test_detail = NULL, test_fingerprint = NULL
       WHERE channel = p_key;
    EXCEPTION WHEN undefined_column THEN NULL;
    END;
  END IF;
  PERFORM public.log_audit_write('outbound_channel_delete', 'outbound_channel', p_key,
    jsonb_build_object('enabled', cur.enabled, 'has_key', cur.secret_enc IS NOT NULL),
    jsonb_build_object('deleted', true, 'cancelled_queued', cancelled, 'archived_destinations', archived),
    btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'channel', p_key,
    'cancelled_queued', cancelled, 'archived_destinations', archived,
    'channels', (public.outbound_channels_json() -> 'channels'));
END $$;

DO $$ BEGIN
  IF to_regprocedure('public.admin_delete_outbound_channel(text,text)') IS NOT NULL THEN
    EXECUTE 'ALTER FUNCTION public.admin_delete_outbound_channel(text,text) OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION public.admin_delete_outbound_channel(text,text) FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_delete_outbound_channel(text,text) TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_delete_outbound_channel(text,text) TO pmis_app';
    END IF;
  END IF;
END $$;
