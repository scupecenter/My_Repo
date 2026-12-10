-- 9779_email_in_receive_grant_gate: email_in_receive (0901) carries the reviewed marker the grant gate asks for.
-- Same body as 0901 plus one comment line. No behaviour, grant, role or table change. The function is the inbound-mail gateway door:
-- there is no session, the caller is the mail gateway, proven by the shared token (sha256 compared with the stored hash), then the
-- enabled switch, the sender allowlist and SPF/DKIM. tools/checks/check-db-grants.mjs only sees app_actor() and the admin helpers, so
-- it listed the function as a writer with no caller check; the marker records the review. 0901 itself stays untouched (shipped).
-- Additive and idempotent (CREATE OR REPLACE). Mirror: apps/api/prisma/migrations/9779_email_in_receive_grant_gate/migration.sql (kept identical).

CREATE OR REPLACE FUNCTION email_in_receive(p_token text, p_from text, p_to text, p_subject text, p_body text, p_spf text, p_dkim text, p_message_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.email_in_cfg(); sender text := lower(btrim(coalesce(p_from, ''))); nid uuid; dup boolean := false;
BEGIN
  -- grant-gate: gateway door, no session; the caller is proven by the shared token hash check below (plus enabled, sender allowlist and SPF/DKIM).
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('email_in_disabled', jsonb_build_object('detail', 'Inbound mail is disabled.'));
  END IF;
  IF btrim(coalesce(p_token, '')) = '' OR sha256(convert_to(encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex'), 'UTF8')) <> sha256(convert_to(coalesce(cfg ->> 'token_hash', ''), 'UTF8')) THEN
    PERFORM public.wf_err('email_in_unauthorized', jsonb_build_object('detail', 'The token does not match.'));
  END IF;
  IF sender = '' OR NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(cfg -> 'allowlist') a
       WHERE sender = a OR (a LIKE '@%' AND sender LIKE '%' || a)) THEN
    PERFORM public.wf_err('email_in_sender_blocked', jsonb_build_object('detail', 'The sender is not on the allowlist.'));
  END IF;
  IF (cfg ->> 'require_auth_results')::boolean
     AND NOT (lower(coalesce(p_spf, '')) = 'pass' AND lower(coalesce(p_dkim, '')) = 'pass') THEN
    PERFORM public.wf_err('email_in_auth_failed', jsonb_build_object('detail', 'SPF and DKIM must both pass.'));
  END IF;
  nid := (SELECT d.id FROM public.email_in_drafts d
          WHERE p_message_id IS NOT NULL AND btrim(p_message_id) <> '' AND d.message_id = left(btrim(p_message_id), 200));
  IF nid IS NOT NULL THEN dup := true; ELSE
    INSERT INTO public.email_in_drafts (message_id, from_addr, to_addr, subject, body_text, spf, dkim)
    VALUES (NULLIF(left(btrim(coalesce(p_message_id, '')), 200), ''),
            left(sender, 320), left(btrim(coalesce(p_to, '')), 320),
            left(btrim(coalesce(p_subject, '')), 300), left(coalesce(p_body, ''), 20000),
            NULLIF(left(lower(btrim(coalesce(p_spf, ''))), 40), ''), NULLIF(left(lower(btrim(coalesce(p_dkim, ''))), 40), ''))
    RETURNING id INTO nid;
    PERFORM public.log_system_write('info', 'email_in', 'inbound mail staged for review',
      jsonb_build_object('draft_id', nid, 'from', sender, 'to', left(btrim(coalesce(p_to, '')), 320),
        'subject', left(btrim(coalesce(p_subject, '')), 300), 'spf', p_spf, 'dkim', p_dkim), NULL, NULL);
  END IF;
  RETURN jsonb_build_object('id', nid, 'dedup', dup);
END $$;

ALTER FUNCTION email_in_receive(text, text, text, text, text, text, text, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION email_in_receive(text, text, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION email_in_receive(text, text, text, text, text, text, text, text) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.email_in_receive(text, text, text, text, text, text, text, text) TO pmis_app;
  END IF;
END $$;
