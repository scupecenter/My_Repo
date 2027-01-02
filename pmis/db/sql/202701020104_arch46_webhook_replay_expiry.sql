-- 202701020104_arch46_webhook_replay_expiry (ARCH46-27): webhook replay protection expires.
-- Mirror: db/sql/202701020104_arch46_webhook_replay_expiry.sql (kept byte-identical).
--
-- Existing, kept as the one door: HMAC signature over <timestamp>.<nonce>.<body>
-- (inbound.signing), timestamp freshness inside the per-source replay window
-- from Settings (60..900s, 9996), nonce shape, and inbound_receive dedup with
-- the unique (source_id, nonce) index answering 409 replay. The gap was
-- expiry: a nonce was burned forever, so a sender could never reuse one even
-- with a fresh timestamp and signature. inbound_replay_expire() clears a nonce
-- only after the maximum window (900s) plus grace has passed since receipt:
-- a captured request replayed after that still fails timestamp freshness, and
-- inside the window the unique index still refuses the second use. The
-- receiver calls it throttled before inbound_receive. Idempotent.

CREATE OR REPLACE FUNCTION public.inbound_replay_expire() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
-- grant-gate: internal replay-nonce expiry tick called by the receiver before inbound_receive; clears only expired nonces, no caller data
DECLARE n integer;
BEGIN
  UPDATE public.inbound_requests
     SET nonce = NULL
   WHERE nonce IS NOT NULL
     AND received_at < now() - interval '960 seconds';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.inbound_replay_expire() FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.inbound_replay_expire() TO %I', r);
    END IF;
  END LOOP;
END $$;

-- Live assertion: the dedup unique index the expiry relies on must exist.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public'
                  AND indexname = 'inbound_requests_nonce_uq') THEN
    RAISE EXCEPTION '202701020104: inbound_requests_nonce_uq missing; replay dedup is not in place';
  END IF;
END $$;
