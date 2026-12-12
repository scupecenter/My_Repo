-- 9650_sms_channel_providers (SMS channel, contract 0.15.9650): the provider choice of the SMS channel.
-- Mirror: db/sql/9650_sms_channel_providers.sql (kept byte-identical).
--
-- Applies after 4038 (open PR #2819), which created outbound_channels with provider 'default' (or 'custom' for an
-- admin-defined channel) and the save door refusing any other provider. This migration widens the provider to the SMS providers of
-- docs/specs/sms-channel.md ('default' keeps the Twilio request #2819 ships; 'twilio' chooses it explicitly;
-- 'vonage' is the second fixed-host provider) and teaches the save door the same per-channel rule. Nothing else
-- changes: no table, no row, no grant, no permission key, no role. Every channel stays off with no key until the
-- admin enters one and turns it on; the seeded rows keep provider 'default'.
-- Merge order: #2819 first, then #3881, then this PR. On a database without 4038 this migration fails at the
-- ALTER TABLE, which is the correct order check, not a silent pass.

ALTER TABLE public.outbound_channels DROP CONSTRAINT IF EXISTS outbound_channels_provider_check;
ALTER TABLE public.outbound_channels ADD CONSTRAINT outbound_channels_provider_check CHECK (provider IN ('default', 'custom', 'twilio', 'vonage'));

-- The save door of 4038, unchanged except the provider rule: sms accepts default, twilio or vonage; an
-- admin-defined custom_* channel keeps provider custom; every other channel still accepts default only.
-- The grants of the function are untouched by CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION admin_save_outbound_channel(p_key text, p_enabled boolean, p_provider text, p_sender text, p_secret_enc text, p_clear_key boolean,
  p_templates jsonb, p_max_attempts integer, p_backoff integer[], p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_channels; errs jsonb := '[]'::jsonb; snd text := btrim(coalesce(p_sender, '')); haskey boolean; t record; before jsonb; tpl jsonb := coalesce(p_templates, '{}'::jsonb);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled IS NULL THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF p_key = 'sms' AND coalesce(p_provider, 'default') NOT IN ('default', 'twilio', 'vonage') THEN errs := errs || public.reg_err_item('/provider', 'invalid', 'default, twilio or vonage.'); END IF;
  IF p_key LIKE 'custom\_%' AND coalesce(p_provider, 'default') <> 'custom' THEN errs := errs || public.reg_err_item('/provider', 'invalid', 'custom.'); END IF;
  IF p_key <> 'sms' AND p_key NOT LIKE 'custom\_%' AND coalesce(p_provider, 'default') <> 'default' THEN errs := errs || public.reg_err_item('/provider', 'invalid', 'default.'); END IF;
  IF p_key = 'whatsapp' AND snd <> '' AND snd !~ '^[0-9]{5,30}$' THEN errs := errs || public.reg_err_item('/sender', 'invalid', 'The sender id of the account (digits).'); END IF;
  IF p_key = 'sms' AND snd <> '' AND snd !~ '^(\+[1-9][0-9]{6,14}|[A-Za-z0-9 ]{3,11})$' THEN errs := errs || public.reg_err_item('/sender', 'invalid', 'A number in international form or a sender name of 3 to 11 letters and digits.'); END IF;
  IF p_key IN ('telegram', 'mock') AND char_length(snd) > 100 THEN errs := errs || public.reg_err_item('/sender', 'invalid', 'At most 100 characters.'); END IF;
  IF jsonb_typeof(tpl) <> 'object' THEN
    errs := errs || public.reg_err_item('/templates', 'invalid', 'An object of texts.');
  ELSE
    FOR t IN SELECT key AS k, value AS v FROM jsonb_each(tpl) LOOP
      IF t.k <> 'default' AND t.k <> ALL (public.outbound_event_kinds()) THEN errs := errs || public.reg_err_item('/templates/' || t.k, 'invalid', 'default or a notification kind.'); CONTINUE; END IF;
      IF jsonb_typeof(t.v) <> 'string' OR char_length(t.v #>> '{}') NOT BETWEEN 1 AND 500
         OR regexp_replace(t.v #>> '{}', '\{(title|event|link|at)\}', '', 'g') ~ '[{}]' THEN
        errs := errs || public.reg_err_item('/templates/' || t.k, 'invalid', 'A text of 1 to 500 characters; only {title}, {event}, {link} and {at} may be used.');
      END IF;
    END LOOP;
  END IF;
  IF p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 8 THEN errs := errs || public.reg_err_item('/max_attempts', 'out_of_range', '1 to 8.'); END IF;
  IF p_backoff IS NULL OR cardinality(p_backoff) NOT BETWEEN 1 AND 8 OR EXISTS (SELECT 1 FROM unnest(p_backoff) b WHERE b NOT BETWEEN 1 AND 1440) THEN
    errs := errs || public.reg_err_item('/backoff_minutes', 'out_of_range', '1 to 8 values of 1 to 1440 minutes.');
  END IF;
  haskey := CASE WHEN coalesce(p_clear_key, false) THEN false ELSE (p_secret_enc IS NOT NULL OR cur.secret_enc IS NOT NULL) END;
  IF coalesce(p_enabled, false) AND p_key <> 'mock' AND NOT haskey THEN errs := errs || public.reg_err_item('/secret', 'required', 'Enter the key of the provider before turning the channel on.'); END IF;
  IF coalesce(p_enabled, false) AND p_key IN ('whatsapp', 'sms') AND snd = '' THEN errs := errs || public.reg_err_item('/sender', 'required', 'Enter the sender before turning the channel on.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := jsonb_build_object('enabled', cur.enabled, 'sender', cur.sender, 'templates', cur.templates, 'max_attempts', cur.max_attempts, 'backoff_minutes', to_jsonb(cur.backoff_minutes), 'has_key', cur.secret_enc IS NOT NULL);
  UPDATE public.outbound_channels SET enabled = p_enabled, provider = coalesce(p_provider, 'default'), sender = snd, templates = tpl, max_attempts = p_max_attempts, backoff_minutes = p_backoff,
    secret_enc = CASE WHEN coalesce(p_clear_key, false) THEN NULL ELSE coalesce(p_secret_enc, secret_enc) END, version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE channel = p_key;
  PERFORM public.log_audit_write('outbound_channel_save', 'outbound_channel', p_key, before,
    jsonb_build_object('enabled', p_enabled, 'sender', snd, 'templates', tpl, 'max_attempts', p_max_attempts, 'backoff_minutes', to_jsonb(p_backoff), 'has_key', haskey, 'key_changed', p_secret_enc IS NOT NULL OR coalesce(p_clear_key, false)),
    btrim(p_reason));
  RETURN public.outbound_channels_json();
END $$;
