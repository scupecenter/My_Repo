-- 9513: email_in_receive carries its grant gate; email_in_cfg is no longer executable by the app role.
--
-- Security review of the 0901 inbound-mail door (auditor-confirmed 2026-12-09):
--   1. email_in_receive is a pre-auth door the app role executes (POST /email-in). Its gate is the token
--      credential match: double SHA-256 of the presented token against the stored digest, before any write.
--      The endpoint is rate limited (email-in.controller.ts:26) and the token is at least 16 characters
--      (0901 settings guard). The body is re-emitted verbatim with only the "-- grant-gate:" marker added,
--      so the door leaves the db-grants warnings without a baseline line. Owner and grants unchanged
--      (CREATE OR REPLACE keeps both): EXECUTE stays with the app role.
--   2. Side finding (low-medium): email_in_cfg returns the stored token digest and was executable by the
--      app role, so any app session could read the unsalted sha256(token). It is only ever called by the
--      owner through the other email_in_* definers (no caller in apps/api/src or tests), so EXECUTE is
--      revoked from the app roles; the definer paths keep working as owner.
-- Mirror: db/sql/9513_email_in_receive_guard.sql (kept byte-identical to
-- apps/api/prisma/migrations/9513_email_in_receive_guard/migration.sql).

CREATE OR REPLACE FUNCTION public.email_in_receive(p_token text, p_from text, p_to text, p_subject text, p_body text, p_spf text, p_dkim text, p_message_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.email_in_cfg(); sender text := lower(btrim(coalesce(p_from, ''))); nid uuid; dup boolean := false;
BEGIN
  -- grant-gate: pre-auth token credential match below (double SHA-256 of the presented token against the stored
  -- digest) before any write; the endpoint is rate limited (email-in.controller.ts:26) and the token is at
  -- least 16 characters (0901 settings guard).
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

-- email_in_cfg exposes the stored token digest; only the email_in_* definers call it, as owner.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE EXECUTE ON FUNCTION public.email_in_cfg() FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE EXECUTE ON FUNCTION public.email_in_cfg() FROM pmis_app;
  END IF;
END $$;
