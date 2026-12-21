-- 9788_integration_health_lag (ERP-FM-38, partial): the confirmed OUTBOUND delivery age on live health reads.
-- Mirror: db/sql/9788_integration_health_lag.sql (kept byte-identical).
--
--   The 9575 per-link health door gains one key, 'outbound_lag_seconds': whole seconds since the link's last confirmed
--   outbound delivery (max(integration_deliveries.sent_at) where status = 'sent', a timestamp the signed
--   integration_send job sets only on a recorded successful HTTP handoff to the ERP endpoint - not ERP-side
--   application, not queue or request time), computed at read time, NULL when the link has never delivered.
--   This is deliberately NOT an overall sync lag: the inbound direction has no applied-level per-link event today
--   (webhook ingest validates intake and creates drafts at most; pull/reconciliation waits for certified connectors),
--   so inbound is not covered and ERP-FM-38 stays partial.
--
--   Visibility boundary (compatibility review): the key is added ONLY for live authorized reads (the admin viewer and
--   the feed gate). When the signed integration_health job calls this door to refresh integration_links.health, the
--   key is omitted, so the persisted, editor-visible health snapshot and both Links GET responses keep their exact
--   9575 shape. The aggregate integration_health_json wraps this door outside the job context and therefore carries
--   the key per link with no second change. No API or worker file changes.
--
--   Contract behavior (documented for the pending contract edit; NOT published here): an additive, optional
--   integer-or-null field on both health 200 responses; units are seconds, computed at read time; a live read always
--   carries the key (null = never delivered) while an instance without this change omits it entirely, so older
--   clients must tolerate absence and newer clients must treat missing as 'not computed'. The journal-based
--   last_success_at and every other existing field, the read gate, audit behavior and grants stay unchanged.
-- Additive, safe to repeat against the exact patched definition. Fail closed if either anchor has drifted.

DO $migration$
DECLARE
  def text;
  decl_anchor constant text := $decl$last_ok timestamptz; q_depth int;$decl$;
  decl_patch constant text := $decl$last_ok timestamptz; last_sent timestamptz; q_depth int;$decl$;
  audit_anchor constant text := $anchor$  IF p_audit THEN PERFORM public.integration_feed_audit_read('link_health', 1, NULL, p_link); END IF;$anchor$;
  lag_patch constant text := $lag$  -- Live authorized reads only; the signed health job persists the original shape.
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'integration_health' THEN
    SELECT max(v.sent_at) INTO last_sent FROM public.integration_deliveries v WHERE v.link_id = p_link AND v.status = 'sent';
    res := res || jsonb_build_object('outbound_lag_seconds',
      CASE WHEN last_sent IS NULL THEN NULL ELSE GREATEST(0, floor(extract(epoch FROM now() - last_sent)))::bigint END);
  END IF;
$lag$;
BEGIN
  -- Use the installed definition so this migration leaves the rest of the function and its attributes intact.
  def := pg_get_functiondef('public.integration_link_health_json(uuid,boolean)'::regprocedure);
  IF (length(def) - length(replace(def, audit_anchor, ''))) <> length(audit_anchor) THEN
    RAISE EXCEPTION '9788: expected one integration_link_health_json audit anchor';
  END IF;
  IF position('outbound_lag_seconds' IN def) > 0 OR position('last_sent' IN def) > 0 THEN
    IF position(lag_patch || audit_anchor IN def) > 0
       AND position(decl_anchor IN def) = 0
       AND (length(def) - length(replace(def, decl_patch, ''))) = length(decl_patch)
       AND (length(def) - length(replace(def, 'outbound_lag_seconds', ''))) = length('outbound_lag_seconds') THEN
      RETURN;
    END IF;
    RAISE EXCEPTION '9788: unexpected existing integration_link_health_json lag definition';
  END IF;
  IF (length(def) - length(replace(def, decl_anchor, ''))) <> length(decl_anchor) THEN
    RAISE EXCEPTION '9788: expected one integration_link_health_json declaration anchor';
  END IF;
  EXECUTE replace(replace(def, decl_anchor, decl_patch), audit_anchor, lag_patch || audit_anchor);
END $migration$;
