-- 9793_integration_silence_enforcement (PMO-08, alert muting): the link silence (9780, POST /integration/links/:id/silence)
-- is honoured by the alert surfaces that read it. Until now silenced_until was stored, validated (future only) and
-- audited, and returned in the links/policies JSON - but nothing read it: the per-link health read kept reporting
-- dead/error counts as live alerts, and the credential-expiry radar kept listing the silenced link's identities and
-- keys, so a silenced link's alerts never stayed quiet.
-- Mirror: db/sql/9793_integration_silence_enforcement.sql (kept byte-identical).
--
--   1. integration_link_health_json (9575) gains two keys on LIVE authorized reads only: 'silenced_until' (the
--      stored timestamp, null when never silenced) and 'silenced' (true while now() is before it). The signed
--      integration_health job's result omits both keys, so the persisted, editor-visible health snapshot and both
--      Links GET responses keep their exact 9575 shape - the same visibility boundary as 9788. The aggregate
--      integration_health_json wraps this door outside the job context and therefore carries the keys per link.
--   2. integration_credentials_expiring (9576) leaves out the credentials of a currently silenced link: identities
--      whose link has silenced_until in the future, and inbound keys whose source is bound (inbound_sources.link_id,
--      9573) to such a link. The radar exists for the expiry alert (the API turns the list into the alert), so
--      staying out of the list is what keeps the alert quiet; the credentials themselves are untouched and reappear
--      once the silence lapses. No API or worker file changes.
--
--   Contract behavior (documented for the pending contract edit; NOT published here): two additive, optional keys
--   on both health 200 responses ('silenced_until' timestamptz-or-null, 'silenced' boolean), computed at read time;
--   a live read always carries both keys while an instance without this change omits them entirely, so older clients
--   must tolerate absence. The radar lists are unchanged in shape, only filtered while a link is silenced. The read
--   gates, audit behavior and grants stay unchanged.
-- Additive, safe to repeat against the exact patched definitions. Fail closed if any anchor has drifted.

DO $migration$
DECLARE
  hdef text;
  edef text;
  audit_anchor constant text := $anchor$  IF p_audit THEN PERFORM public.integration_feed_audit_read('link_health', 1, NULL, p_link); END IF;$anchor$;
  silence_patch constant text := $silence$  -- Live authorized reads only; the signed health job persists the original shape.
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'integration_health' THEN
    res := res || jsonb_build_object('silenced_until', l.silenced_until,
      'silenced', (l.silenced_until IS NOT NULL AND l.silenced_until > now()));
  END IF;
$silence$;
  id_anchor constant text := $anchor$        AND i.expires_at < now() + make_interval(days => warn)), '[]'),$anchor$;
  id_patch constant text := $patch$        AND i.expires_at < now() + make_interval(days => warn)
        AND NOT EXISTS (SELECT 1 FROM public.integration_links l WHERE l.id = i.link_id AND l.silenced_until IS NOT NULL AND l.silenced_until > now())), '[]'),$patch$;
  key_anchor constant text := $anchor$        AND k.expires_at < now() + make_interval(days => warn)), '[]'));$anchor$;
  key_patch constant text := $patch$        AND k.expires_at < now() + make_interval(days => warn)
        AND NOT EXISTS (SELECT 1 FROM public.inbound_sources s JOIN public.integration_links l ON l.id = s.link_id WHERE s.id = k.source_id AND l.silenced_until IS NOT NULL AND l.silenced_until > now())), '[]'));$patch$;
BEGIN
  -- (1) Health read: carry the silence state on live reads only.
  hdef := pg_get_functiondef('public.integration_link_health_json(uuid,boolean)'::regprocedure);
  IF position('silenced_until' IN hdef) > 0 THEN
    IF position(silence_patch || audit_anchor IN hdef) = 0 THEN
      RAISE EXCEPTION '9793: unexpected existing integration_link_health_json silence definition';
    END IF;
  ELSE
    IF (length(hdef) - length(replace(hdef, audit_anchor, ''))) <> length(audit_anchor) THEN
      RAISE EXCEPTION '9793: expected one integration_link_health_json audit anchor';
    END IF;
    EXECUTE replace(hdef, audit_anchor, silence_patch || audit_anchor);
  END IF;
  -- (2) Expiry radar: silenced links' credentials stay out of the alert list.
  edef := pg_get_functiondef('public.integration_credentials_expiring()'::regprocedure);
  IF position('silenced_until' IN edef) > 0 THEN
    IF position(id_patch IN edef) = 0 OR position(key_patch IN edef) = 0 THEN
      RAISE EXCEPTION '9793: unexpected existing integration_credentials_expiring silence definition';
    END IF;
  ELSE
    IF (length(edef) - length(replace(edef, id_anchor, ''))) <> length(id_anchor) THEN
      RAISE EXCEPTION '9793: expected one integration_credentials_expiring identities anchor';
    END IF;
    IF (length(edef) - length(replace(edef, key_anchor, ''))) <> length(key_anchor) THEN
      RAISE EXCEPTION '9793: expected one integration_credentials_expiring keys anchor';
    END IF;
    EXECUTE replace(replace(edef, id_anchor, id_patch), key_anchor, key_patch);
  END IF;
END $migration$;

-- Registry declaration for the integrations.global key seeded by 9569 (the
-- registry table itself is 9639, so the declaration lands here, after it):
-- declared once with its complete seed default, global scope only, its owner
-- door and screen; no default value changes and an admin-set value is untouched.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('integrations.global', 'integrations', 'object', '{"skew_seconds": 300, "idempotency_window_hours": 24, "retry": {"max_attempts": 3, "backoff": "fixed", "base_seconds": 60, "jitter": true}, "dlq_retention_days": 90, "mapping_max_entries": 40, "value_maps_max_entries": 10000, "journal_retention_days": 180, "journal_page_size": 100, "conflicts_retention_days": 180, "rollback_window_days": 30, "identities_max_per_link": 5, "identities_expiry_days": 365, "identities_rate_per_min": 120, "keys_max_active": 2, "credential_expiry_days": 30, "health": {"dead_threshold": 1, "failure_rate_pct": 20, "no_success_hours": 24}, "correlation_header": "x-correlation-id", "outbox": {"enabled": false, "retention_days": 30}, "subscription_api_enabled": false, "feed_page_cap": 1000, "currency_precision": 2, "version": 1}'::jsonb, 'admin_save_integrations_global', '/settings/integration/global', 'Integration global defaults (migration 9569): skew, idempotency, retry, retention, mapping, identity, health, outbox and feed limits; every capability off by default.', 'integration registry (9793): declared with its seed default', now(), ARRAY['global'], '{"required_keys": ["skew_seconds", "idempotency_window_hours", "retry", "dlq_retention_days", "mapping_max_entries", "value_maps_max_entries", "journal_retention_days", "journal_page_size", "conflicts_retention_days", "rollback_window_days", "identities_max_per_link", "identities_expiry_days", "identities_rate_per_min", "keys_max_active", "credential_expiry_days", "health", "correlation_header", "outbox", "subscription_api_enabled", "feed_page_cap", "currency_precision", "version"]}'::jsonb, '{"control":"json","section":"integrations/global","label_en":"Integration global settings","label_ar":"إعدادات التكامل العامة","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/integration/global","en":"Integration global settings screen","ar":"شاشة إعدادات التكامل العامة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
