-- Definer doors close (ARCH46-28, migration 9999991): no SECURITY DEFINER function is EXECUTE-able by PUBLIC,
-- and a bare application session (no signed context) is refused by the doors this migration patched.
-- Every case is rolled back.

-- @case DEF-CLOSE-01
-- @title no SECURITY DEFINER function in public is EXECUTE-able by PUBLIC
-- @category definer-doors-close
-- @expect output 0
SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef AND has_function_privilege('public', p.oid, 'EXECUTE');
-- @end

-- @case DEF-CLOSE-02
-- @title outbound_claim with no signed context is refused (signed tier)
-- @category definer-doors-close
-- @expect error 42501 signed context required
SELECT * FROM outbound_claim(1);
-- @end

-- @case DEF-CLOSE-03
-- @title mail_claim with no signed context is refused (signed tier)
-- @category definer-doors-close
-- @expect error 42501 signed context required
SELECT * FROM mail_claim(1);
-- @end

-- @case DEF-CLOSE-04
-- @title rl_hit with no signed context is refused (signed tier)
-- @category definer-doors-close
-- @expect error 42501 signed context required
SELECT rl_hit('def-close', 0, 60000, 1);
-- @end

-- @case DEF-CLOSE-05
-- @title comment_react with no session is refused (user tier)
-- @category definer-doors-close
-- @expect error 42501 sign in or job context required
SELECT comment_react(gen_random_uuid(), 'like');
-- @end

-- @case DEF-CLOSE-06
-- @title comment_thread_action with no session is refused (user tier, merged after the baseline)
-- @category definer-doors-close
-- @expect error 42501 sign in or job context required
SELECT comment_thread_action('react', gen_random_uuid(), 'like', NULL);
-- @end

-- @case DEF-CLOSE-07
-- @title support_emit with no signed context is refused (signed tier, merged after the baseline)
-- @category definer-doors-close
-- @expect error 42501 signed context required
SELECT support_emit('def_close_probe', NULL, '{}'::jsonb);
-- @end

-- @case DEF-CLOSE-08
-- @title integration_outbox_enqueue with no signed context is refused (signed tier, merged after the baseline)
-- @category definer-doors-close
-- @expect error 42501 signed context required
SELECT integration_outbox_enqueue('def_close_probe', gen_random_uuid(), 'upsert', '{}'::jsonb, 'def-close-probe');
-- @end
