-- 9750_inbound_reject_aggregate (L-8 of the v3 findings; renumbered from 9141 in the wave6 restack):
-- the flood guard of inbound_reject (at most 2000 rejected rows per source and day) no longer drops
-- the rest silently. After the 2000th row of the day, one aggregate row per source and day (status
-- rejected, reason flood_aggregate) counts the further rejections: how many, the first and last
-- time, the last address and the last reason. The admin log (admin_inbound_requests) already lists
-- it, so a flood and anything real hidden in it stay visible. Still bounded: one row, not one per
-- request.
-- Why the renumber and the patch form: 9421_inbound_job_gates (on main) rebuilds inbound_reject
-- with the verified inbound_require_receive() gate and asserts the 4084 definition before it, so
-- 9141 running before 9421 would have been reverted by it. 9750 runs after 9421 and patches the
-- stored definition in place (repo rule: no accumulating function rebuilt from an old body),
-- anchored on the 9421 text, idempotent, and raises when the anchor is missing. Signature, owner
-- and grants are untouched. No table, no policy, no grant, no permission key.
-- Mirror: db/sql/9750_inbound_reject_aggregate.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $patch$
DECLARE
  def text;
  anchor text := $a$
BEGIN
  PERFORM public.inbound_require_receive();$a$;
  patched text := $a$
DECLARE n integer; day_start timestamptz := date_trunc('day', now());
BEGIN
  PERFORM public.inbound_require_receive();
  SELECT count(*) INTO n FROM public.inbound_requests x
   WHERE x.source_id = p_source AND x.status = 'rejected' AND x.received_at >= day_start AND x.reason IS DISTINCT FROM 'flood_aggregate';
  IF n >= 2000 THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('inbound_flood:' || p_source::text, 0));
    UPDATE public.inbound_requests x
       SET mapped = jsonb_build_object(
             'count', coalesce((x.mapped ->> 'count')::bigint, 0) + 1,
             'first_at', coalesce(x.mapped -> 'first_at', to_jsonb(now())),
             'last_at', to_jsonb(now()),
             'last_ip', left(p_ip, 64),
             'last_reason', left(p_reason, 200))
     WHERE x.source_id = p_source AND x.status = 'rejected' AND x.reason = 'flood_aggregate' AND x.received_at >= day_start;
    IF NOT FOUND THEN
      INSERT INTO public.inbound_requests (source_id, ip, status, reason, mapped)
      VALUES (p_source, left(p_ip, 64), 'rejected', 'flood_aggregate',
              jsonb_build_object('count', 1, 'first_at', to_jsonb(now()), 'last_at', to_jsonb(now()), 'last_ip', left(p_ip, 64), 'last_reason', left(p_reason, 200)));
    END IF;
    RETURN;
  END IF;$a$;
  old_tail text := $a$  IF (SELECT count(*) FROM public.inbound_requests x WHERE x.source_id = p_source AND x.status = 'rejected' AND x.received_at >= date_trunc('day', now())) >= 2000 THEN RETURN; END IF;
$a$;
BEGIN
  def := pg_get_functiondef('public.inbound_reject(uuid,text,text,text)'::regprocedure);
  IF position('flood_aggregate' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'inbound_reject: the 9421 gate anchor was not found'; END IF;
    IF position(old_tail IN def) = 0 THEN RAISE EXCEPTION 'inbound_reject: the 9421 flood-guard anchor was not found'; END IF;
    def := replace(def, anchor, patched);
    def := replace(def, old_tail, '');
    EXECUTE def;
  END IF;
END $patch$;
