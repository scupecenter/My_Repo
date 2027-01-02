-- 202701021402_calls_report_center (#4267, packages 35 LiveKit / 42 TURN, point 9):
-- the dedicated Report Center surface for Connect calls. Two ready reports
-- (calls_activity, turn_delivery) read through this one definer door; the
-- call ledger, delivered invitations (central notifications), webhook/egress
-- ledgers and the server config
-- stay definer-only with FORCE RLS and are never read directly by the
-- application role. The door returns aggregates and ledger facts only:
-- never a room name, a token, a secret, a TURN credential or a participant
-- name. Sorts after 9995691 and before 99957, the 9997 RLS sweep and the
-- 9998 definer patch. Mirror: db/sql/202701021402_calls_report_center.sql
-- (kept byte-identical).

CREATE OR REPLACE FUNCTION public.calls_report_json(
  p_kind text, p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_limit integer DEFAULT 5000)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim integer := greatest(1, least(coalesce(p_limit, 5000), 5000));
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_kind = 'calls' THEN
    RETURN (
      WITH rows AS (
        SELECT c.id, c.kind, c.started_at, c.ended_at,
               (SELECT count(*)::int FROM public.notifications d
                 WHERE d.kind = 'call_incoming' AND d.link = '/connect/calls/' || c.id::text) AS invitations,
               (SELECT count(*)::int FROM public.notifications d
                 WHERE d.kind = 'call_incoming' AND d.link = '/connect/calls/' || c.id::text) AS delivered,
               (SELECT count(*)::int FROM public.connect_call_egress e WHERE e.call_id = c.id) AS recordings
          FROM public.connect_calls c
         WHERE (p_from IS NULL OR c.started_at::date >= p_from)
           AND (p_to IS NULL OR c.started_at::date <= p_to)
         ORDER BY c.started_at DESC, c.id DESC
         LIMIT lim + 1
      )
      SELECT jsonb_build_object(
        'truncated', (SELECT count(*) FROM rows) > lim,
        'rows', coalesce((SELECT jsonb_agg(row ORDER BY started_at DESC) FROM (
            SELECT jsonb_build_object(
                     'call_id', r.id,
                     'state', CASE WHEN r.ended_at IS NULL THEN 'live' ELSE 'ended' END,
                     'surface', r.kind,
                     'started_at', r.started_at,
                     'ended_at', r.ended_at,
                     'duration_seconds', CASE WHEN r.ended_at IS NULL THEN NULL
                       ELSE greatest(0, extract(epoch FROM (r.ended_at - r.started_at))::int) END,
                     'invitations', r.invitations,
                     'delivered', r.delivered,
                     'recordings', r.recordings) AS row,
                   r.started_at
              FROM (SELECT * FROM rows LIMIT lim) r) s), '[]'::jsonb))
    );
  ELSIF p_kind = 'turn' THEN
    RETURN (
      SELECT jsonb_build_object(
        'truncated', false,
        'config', (SELECT jsonb_build_object(
                     'livekit_configured', c.url <> '' AND c.api_key <> '' AND c.secret_enc IS NOT NULL,
                     'turn_configured', c.turn_url <> '' AND c.turn_secret_enc IS NOT NULL,
                     'last_test_ok', c.last_test_ok,
                     'last_test_at', c.last_test_at)
                   FROM public.connect_calls_config c WHERE c.id = 1),
        'rows', coalesce((SELECT jsonb_agg(row ORDER BY state) FROM (
            SELECT jsonb_build_object(
                     'state', 'sent',
                     'channel', d.channel,
                     'deliveries', count(*)::int,
                     'attempts', count(*)::int,
                     'dead_letter', 0) AS row,
                   'sent' AS state
              FROM public.notifications d
             WHERE d.kind = 'call_incoming'
               AND d.link ~ '^/connect/calls/[0-9a-fA-F-]{36}$'
               AND (p_from IS NULL OR d.created_at::date >= p_from)
               AND (p_to IS NULL OR d.created_at::date <= p_to)
             GROUP BY d.channel) s), '[]'::jsonb))
    );
  END IF;
  PERFORM public.wf_err('validation_failed',
    jsonb_build_object('detail', 'kind is calls or turn.'));
  RETURN NULL;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calls_report_json(text,date,date,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
  END LOOP;
END $$;
