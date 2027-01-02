-- 999635 INT-07: mailbox automatic sync claim/record (job door, SKIP LOCKED, backoff, error after N).
ALTER TABLE IF EXISTS public.mail_accounts
  ADD COLUMN IF NOT EXISTS sync_interval_minutes integer NOT NULL DEFAULT 15
    CHECK (sync_interval_minutes BETWEEN 1 AND 1440),
  ADD COLUMN IF NOT EXISTS sync_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_sync_at timestamptz;
CREATE OR REPLACE FUNCTION public.mailbox_sync_claim(p_limit int DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mailbox_sync' THEN
    RAISE EXCEPTION 'mailbox_sync_claim is a job door' USING ERRCODE='insufficient_privilege'; END IF;
  WITH due AS (
    SELECT a.id FROM public.mail_accounts a
    WHERE a.status IN ('active','error')
      AND coalesce(a.next_sync_at, a.last_sync_at + make_interval(mins => a.sync_interval_minutes), '-infinity'::timestamptz) <= now()
      AND coalesce((a.config->>'auto_sync')::boolean, true)
    ORDER BY a.last_sync_at NULLS FIRST LIMIT least(greatest(coalesce(p_limit,20),1),100)
    FOR UPDATE SKIP LOCKED),
  upd AS (UPDATE public.mail_accounts a SET next_sync_at = now() + make_interval(mins => a.sync_interval_minutes)
          FROM due d WHERE a.id=d.id RETURNING a.*)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'account', jsonb_build_object('id',u.id,'provider',u.provider,'email_address',u.email_address,
      'display_name',u.display_name,'config',u.config,'status',u.status),
    'secret_enc', (SELECT s.secret_enc FROM public.mail_account_secrets s WHERE s.account_id=u.id))), '[]'::jsonb)
  INTO v FROM upd u;
  RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.mailbox_sync_record(p_account uuid, p_status text, p_detail text,
  p_messages jsonb, p_cursor text, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: mailbox_sync job door called by the signed mailbox_sync tick in the API; EXECUTE revoked from PUBLIC below, granted to sham_app/sham_definer only; writes only the claimed account sync outcome.
DECLARE v_user uuid; v_msg jsonb; v_stored int := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mailbox_sync' THEN
    RAISE EXCEPTION 'mailbox_sync_record is a job door' USING ERRCODE='insufficient_privilege'; END IF;
  SELECT user_id INTO v_user FROM public.mail_accounts WHERE id=p_account;
  IF v_user IS NULL THEN RETURN jsonb_build_object('stored',0); END IF;
  IF p_status='ok' AND p_messages IS NOT NULL THEN
    FOR v_msg IN SELECT value FROM jsonb_array_elements(p_messages) LOOP
      INSERT INTO public.mail_messages (user_id, account_id, provider_msg_id, folder, subject, from_address,
        to_addresses, cc_addresses, snippet, body_text, body_html, received_at, is_read, has_attachments)
      VALUES (v_user, p_account, left(coalesce(v_msg->>'provider_msg_id', md5(v_msg::text)),500),
        left(coalesce(v_msg->>'folder','inbox'),60), left(coalesce(v_msg->>'subject',''),500),
        left(coalesce(v_msg->>'from',''),500), coalesce(v_msg->'to','[]'::jsonb), coalesce(v_msg->'cc','[]'::jsonb),
        left(coalesce(v_msg->>'snippet',''),500), left(coalesce(v_msg->>'body_text',''),100000),
        left(v_msg->>'body_html',200000), coalesce((v_msg->>'received_at')::timestamptz, now()),
        coalesce((v_msg->>'is_read')::boolean,false), coalesce((v_msg->>'has_attachments')::boolean,false))
      ON CONFLICT (account_id, provider_msg_id) DO NOTHING;
      v_stored := v_stored + 1;
    END LOOP;
  END IF;
  UPDATE public.mail_accounts SET
    last_sync_at = CASE WHEN p_status='ok' THEN now() ELSE last_sync_at END,
    sync_cursor = coalesce(p_cursor, sync_cursor),
    sync_failures = CASE WHEN p_status='ok' THEN 0 ELSE sync_failures + 1 END,
    status = CASE WHEN p_status='ok' THEN 'active'
                  WHEN sync_failures + 1 >= 5 THEN 'error' ELSE status END,
    last_error = CASE WHEN p_status='ok' THEN NULL ELSE left(p_error,1000) END,
    next_sync_at = now() + make_interval(mins => CASE WHEN p_status='ok' THEN sync_interval_minutes
                  ELSE least(240, sync_interval_minutes * (sync_failures + 2)) END),
    updated_at = now() WHERE id=p_account;
  INSERT INTO public.mail_sync_log (user_id, account_id, kind, status, detail)
  VALUES (v_user, p_account, 'sync', CASE WHEN p_status='ok' THEN 'ok' ELSE 'error' END, left(coalesce(p_detail,''),1000));
  RETURN jsonb_build_object('stored', v_stored);
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mailbox_sync_claim(integer)','mailbox_sync_record(uuid,text,text,jsonb,text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
