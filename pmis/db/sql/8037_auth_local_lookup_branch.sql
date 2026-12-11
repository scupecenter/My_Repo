-- 8037_auth_local_lookup_branch: auth_local_lookup() resolves one identifier (employee id, email or phone) to a local account. As one
-- query with the three shapes OR-ed together, the planner could not tell which branch an identifier takes (the shape tests sit on the
-- parameter), so it scanned the whole users table on every call — about 7.5 ms with 4,000 users. GET /users calls it once per listed row,
-- so a page of 200 paid about 1.5 s there alone, and the users-list-scale suite (five sequential page calls in 30 s) timed out on CI
-- (best page 7,553 ms). The function now branches on the identifier shape first, and each branch is one equality on an indexed column
-- (users_employee_id_key, users_email_key, users_phone_key), so a call is one index probe. The three shapes are mutually exclusive (four
-- digits, an '@', a leading '+'), and an identifier matching none of them still returns no row, so every call returns exactly what it
-- returned before. No table, no permission, no API change.
-- Mirror: db/sql/8037_auth_local_lookup_branch.sql (kept identical to prisma/migrations/8037_auth_local_lookup_branch/migration.sql).

CREATE OR REPLACE FUNCTION auth_local_lookup(p_identifier text)
RETURNS TABLE (user_id uuid, password_hash text, must_change boolean, locked_until timestamptz, status "UserStatus")
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_identifier ~ '^[0-9]{4}$' THEN
    RETURN QUERY SELECT u.id, c.password_hash, c.must_change, c.locked_until, u.status
    FROM public.users u JOIN public.local_credentials c ON c.user_id = u.id
    WHERE c.enabled AND NOT u.is_break_glass AND u.deleted_at IS NULL
      AND u.status IN ('active', 'pending_assignment') AND u.employee_id = p_identifier
    LIMIT 1;
  ELSIF position('@' in p_identifier) > 0 THEN
    RETURN QUERY SELECT u.id, c.password_hash, c.must_change, c.locked_until, u.status
    FROM public.users u JOIN public.local_credentials c ON c.user_id = u.id
    WHERE c.enabled AND NOT u.is_break_glass AND u.deleted_at IS NULL
      AND u.status IN ('active', 'pending_assignment') AND u.email = lower(btrim(p_identifier))
    LIMIT 1;
  ELSIF p_identifier ~ '^\+[1-9][0-9]{7,14}$' THEN
    RETURN QUERY SELECT u.id, c.password_hash, c.must_change, c.locked_until, u.status
    FROM public.users u JOIN public.local_credentials c ON c.user_id = u.id
    WHERE c.enabled AND NOT u.is_break_glass AND u.deleted_at IS NULL
      AND u.status IN ('active', 'pending_assignment') AND u.phone = p_identifier
    LIMIT 1;
  END IF;
  RETURN;
END $$;
