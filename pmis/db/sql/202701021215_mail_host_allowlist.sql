-- 202701021215_mail_host_allowlist (TEST2-35, 2026-12-18): the on-prem mail host allowlist moves from the
-- server environment into Settings. Setting mail.host_allowlist = {"hosts": ["mail.example.local"]}.
-- A listed exact host may resolve to a private address (the SSRF guard in mailbox/providers.ts);
-- every other private/loopback/metadata target stays refused. MAIL_HOST_ALLOWLIST in the environment
-- still works and its hosts are added to the setting's (operator-owned, the setting cannot remove
-- them). Changed only through admin_save_mail_host_allowlist: admin.settings edit, reason, If-Match,
-- audited as mail_host_allowlist_update. No table: the setting row only.
-- Mirror: db/sql/202701021215_mail_host_allowlist.sql (kept identical).

CREATE OR REPLACE FUNCTION mail_host_allowlist_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'mail.host_allowlist';
  RETURN jsonb_build_object(
    'hosts', coalesce(s.value -> 'hosts', '[]'::jsonb),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_mail_host_allowlist(p_hosts jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; h text; clean jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('mail.host_allowlist', '{"hosts": []}'::jsonb, 'TEST2-35: exact on-prem mail hosts allowed to resolve to private addresses. Changed only through admin_save_mail_host_allowlist.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'mail.host_allowlist' FOR UPDATE;
  cur := public.mail_host_allowlist_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_hosts IS NULL OR jsonb_typeof(p_hosts) <> 'array' OR jsonb_array_length(p_hosts) > 50 THEN
    errs := errs || public.reg_err_item('/hosts', 'invalid', 'A list of at most 50 exact host names.');
  ELSE
    FOR h IN SELECT lower(btrim(x)) FROM jsonb_array_elements_text(p_hosts) x LOOP
      IF h !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' AND h !~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' THEN
        errs := errs || public.reg_err_item('/hosts', 'invalid', 'Exact host names or IPv4 addresses only, no wildcards: ' || h);
      ELSIF NOT (clean @> to_jsonb(h)) THEN
        clean := clean || to_jsonb(h);
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('hosts', clean), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'mail.host_allowlist';
  after := public.mail_host_allowlist_json();
  PERFORM public.log_audit_write('mail_host_allowlist_update', 'setting', 'mail.host_allowlist', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_host_allowlist_json()', 'admin_save_mail_host_allowlist(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
