-- 9650_sms_channel_providers (SMS channel, contract 0.15.9650): the provider choice of the SMS channel.
-- Mirror: db/sql/9650_sms_channel_providers.sql (kept byte-identical).
--
-- Applies after 4038 (#2819), which created outbound_channels with provider 'default' (or 'custom' for an
-- admin-defined channel) and the save door refusing any other provider. This migration widens the provider to
-- the SMS providers of docs/specs/sms-channel.md ('default' keeps the Twilio request #2819 ships; 'twilio'
-- chooses it explicitly; 'vonage' is the second fixed-host provider) and teaches the save door the same
-- per-channel rule. Nothing else changes: no table, no row, no grant, no permission key, no role. Every
-- channel stays off with no key until the admin enters one and turns it on; the seeded rows keep provider
-- 'default'. On a database without 4038 this migration fails at the ALTER TABLE, which is the correct order
-- check, not a silent pass.
--
-- The save door is patched in place (asserted, idempotent, the 9626/9627 pattern) instead of replaced, so the
-- WhatsApp approved-template keys (9626) and the custom auth-none rule (9627) already in the door stay.

ALTER TABLE public.outbound_channels DROP CONSTRAINT IF EXISTS outbound_channels_provider_check;
ALTER TABLE public.outbound_channels ADD CONSTRAINT outbound_channels_provider_check CHECK (provider IN ('default', 'custom', 'twilio', 'vonage'));

DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.admin_save_outbound_channel(text,boolean,text,text,text,boolean,jsonb,integer,integer[],text,integer)'::regprocedure);
  IF position('twilio' IN def) = 0 THEN
    n := E'  IF coalesce(p_provider, ''default'') <> ''default'' AND NOT (p_key LIKE ''custom\\_%'' AND p_provider = ''custom'') THEN errs := errs || public.reg_err_item(''/provider'', ''invalid'', ''default (custom for an admin-defined channel).''); END IF;';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION '9650 admin_save_outbound_channel: provider line % times, expected 1', cnt; END IF;
    def := replace(def, n,
      E'  IF p_key = ''sms'' AND coalesce(p_provider, ''default'') NOT IN (''default'', ''twilio'', ''vonage'') THEN errs := errs || public.reg_err_item(''/provider'', ''invalid'', ''default, twilio or vonage.''); END IF;\n'
      || E'  IF p_key LIKE ''custom\\_%'' AND coalesce(p_provider, ''default'') <> ''custom'' THEN errs := errs || public.reg_err_item(''/provider'', ''invalid'', ''custom.''); END IF;\n'
      || E'  IF p_key <> ''sms'' AND p_key NOT LIKE ''custom\\_%'' AND coalesce(p_provider, ''default'') <> ''default'' THEN errs := errs || public.reg_err_item(''/provider'', ''invalid'', ''default.''); END IF;');
    EXECUTE def;
  END IF;
END $$;
