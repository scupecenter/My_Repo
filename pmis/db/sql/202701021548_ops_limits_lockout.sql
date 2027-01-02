-- 202701021548_ops_limits_lockout (hardcoded-constants sweep, owner decision 2026-12-04): the account lockout and the short sign-in windows join the
-- operational limits (Settings > Security > Limits, setting ops.limits). Every default is the number the code used before, so nothing changes
-- until a System Admin saves a value (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row ops_limits_update).
-- Mirror: db/sql/202701021548_ops_limits_lockout.sql (kept identical to prisma/migrations/202701021548_ops_limits_lockout/migration.sql).
--
--   lockout.failures       (5, 3..20)    wrong passwords in a row, and wrong two-factor codes in a row, that lock the account (009, 032 wrote 5).
--   lockout.minutes        (15, 1..1440) how long the account stays locked (009, 032 wrote interval '15 minutes').
--   lockout.known_ip_days  (90, 0..365)  while locked, the correct password is still accepted from an address the account signed in
--                                        from within this many days, so wrong passwords cannot keep a victim locked out (0 turns it off).
--   signin.pending_minutes (5, 2..30)    how long a half-finished sign-in (password done, code or passkey to come) lives (032, 068, 293 wrote 5 minutes).
--   totp.enrol_minutes     (10, 2..60)   how long a started two-factor enrolment waits for its first code (032, 033, 043, 068 wrote 10 minutes).
--
-- The one-minute and six-minute proofs of a fresh password and code stay in code: they are part of the sign-in protocol, not a policy.
-- ops_limits_catalogue() and the sign-in functions are accumulating (many migrations redefine them), so each one is patched in place from its live
-- definition, never rebuilt from an old copy. A patch refuses to run when the text it replaces is not found exactly the expected number of times.
-- Idempotent: a second run finds the new text and changes nothing. No table, no permission, no role.

DO $$
DECLARE
  d text;
  p text;
  n int;
  f text;
  sig text;
  pairs text[][] := ARRAY[
    ARRAY['public.auth_local_result(uuid,boolean)', 'lockout'],
    ARRAY['public.auth_totp_note_failure(uuid)', 'lockout'],
    ARRAY['public.auth_pending_create(uuid,text,text,inet)', 'pending'],
    ARRAY['public.auth_passkey_challenge_create(uuid,text,text)', 'pending'],
    ARRAY['public.auth_totp_begin_enrol(uuid,text,text,text)', 'enrol'],
    ARRAY['public.auth_totp_self_pending_secret(uuid,uuid)', 'enrol'],
    ARRAY['public.auth_totp_self_confirm_enrol(uuid,uuid,bigint,text[])', 'enrol']
  ];
  i int;
BEGIN
  -- 1. The catalogue: four entries at the head of the list (the tail is owned by other migrations).
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('lockout.minutes' IN d) = 0 THEN
    p := 'jsonb_build_array(';
    n := (length(d) - length(replace(d, p, ''))) / length(p);
    IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
    d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''lockout.failures'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 5, ''min'', 3, ''max'', 20),'
      || E'\n    jsonb_build_object(''key'', ''lockout.minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 15, ''min'', 1, ''max'', 1440),'
      || E'\n    jsonb_build_object(''key'', ''lockout.known_ip_days'', ''group'', ''sessions'', ''unit'', ''days'', ''default'', 90, ''min'', 0, ''max'', 365),'
      || E'\n    jsonb_build_object(''key'', ''signin.pending_minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 5, ''min'', 2, ''max'', 30),'
      || E'\n    jsonb_build_object(''key'', ''totp.enrol_minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 10, ''min'', 2, ''max'', 60),');
    EXECUTE d;
  END IF;

  -- 2. The sign-in functions read the limits.
  FOR i IN 1 .. array_length(pairs, 1) LOOP
    sig := pairs[i][1];
    SELECT pg_get_functiondef(sig::regprocedure) INTO d;
    IF position('public.ops_limit(' IN d) > 0 THEN CONTINUE; END IF;
    IF pairs[i][2] = 'lockout' THEN
      p := 'interval ''15 minutes''';
      n := (length(d) - length(replace(d, p, ''))) / length(p);
      IF n <> 1 THEN RAISE EXCEPTION '%: the lock time was not found exactly once (%)', sig, n; END IF;
      d := replace(d, p, 'make_interval(mins => public.ops_limit(''lockout.minutes''))');
      p := '>= 5 THEN';
      n := (length(d) - length(replace(d, p, ''))) / length(p);
      IF n <> 1 THEN RAISE EXCEPTION '%: the failure count was not found exactly once (%)', sig, n; END IF;
      d := replace(d, p, '>= public.ops_limit(''lockout.failures'') THEN');
    ELSIF pairs[i][2] = 'pending' THEN
      p := 'interval ''5 minutes''';
      n := (length(d) - length(replace(d, p, ''))) / length(p);
      IF n <> 1 THEN RAISE EXCEPTION '%: the 5 minute window was not found exactly once (%)', sig, n; END IF;
      d := replace(d, p, 'make_interval(mins => public.ops_limit(''signin.pending_minutes''))');
    ELSE
      p := 'interval ''10 minutes''';
      n := (length(d) - length(replace(d, p, ''))) / length(p);
      IF n <> 1 THEN RAISE EXCEPTION '%: the 10 minute window was not found exactly once (%)', sig, n; END IF;
      d := replace(d, p, 'make_interval(mins => public.ops_limit(''totp.enrol_minutes''))');
    END IF;
    EXECUTE d;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_lockout_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('lockout.failures', 'lockout.minutes', 'lockout.known_ip_days', 'signin.pending_minutes', 'totp.enrol_minutes'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the account lockout and the short sign-in windows join Settings > Security > Limits (migration 4005).');
