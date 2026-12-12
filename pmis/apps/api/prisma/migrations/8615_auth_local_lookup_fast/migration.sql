-- 8615_auth_local_lookup_fast: auth_local_lookup() is called once per row by the /users list (LATERAL) and by local sign-in, and its
-- WHERE is an OR of three identifier branches (4-digit employee code / email / phone) guarded by regexes. With a parameter the planner
-- cannot prove which branch matches, so the generic plan seq-scans the whole users table on every call (~6 ms warm, ~50 ms cold, per
-- call; ~2.2 s for one 200-row page, ~3 s for the full list query). Splitting the OR into three UNION ALL branches — one indexed
-- equality each (employee_id / email / phone) — lets every branch use its unique index, and the regex guards become one-time filters
-- that skip the non-matching branches entirely. The branches are mutually exclusive by identifier shape (a 4-digit code contains no
-- '@' and no leading '+'; an email contains '@'; a phone is '+' followed by digits), so the rewrite is semantically identical to the
-- OR; LIMIT 1 is kept. Measured on a probe DB with 4,000 users: a 200-row /users page with the lateral joins fell from 2,202 ms to
-- 11 ms, and the function returns the identical row for a real local credential.
-- Mirror: db/sql/8615_auth_local_lookup_fast.sql (kept identical).
CREATE OR REPLACE FUNCTION public.auth_local_lookup(p_identifier text)
 RETURNS TABLE(user_id uuid, password_hash text, must_change boolean, locked_until timestamp with time zone, status "UserStatus")
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT u.id, c.password_hash, c.must_change, c.locked_until, u.status
  FROM public.users u JOIN public.local_credentials c ON c.user_id = u.id
  WHERE c.enabled AND NOT u.is_break_glass AND u.deleted_at IS NULL
    AND u.status IN ('active', 'pending_assignment')
    AND p_identifier ~ '^[0-9]{4}$' AND u.employee_id = p_identifier
  UNION ALL
  SELECT u.id, c.password_hash, c.must_change, c.locked_until, u.status
  FROM public.users u JOIN public.local_credentials c ON c.user_id = u.id
  WHERE c.enabled AND NOT u.is_break_glass AND u.deleted_at IS NULL
    AND u.status IN ('active', 'pending_assignment')
    AND position('@' in p_identifier) > 0 AND u.email = lower(btrim(p_identifier))
  UNION ALL
  SELECT u.id, c.password_hash, c.must_change, c.locked_until, u.status
  FROM public.users u JOIN public.local_credentials c ON c.user_id = u.id
  WHERE c.enabled AND NOT u.is_break_glass AND u.deleted_at IS NULL
    AND u.status IN ('active', 'pending_assignment')
    AND p_identifier ~ '^\+[1-9][0-9]{7,14}$' AND u.phone = p_identifier
  LIMIT 1
$function$;
