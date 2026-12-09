-- 9492_wh_store_header_and_radar_door (additive, idempotent; contract unchanged). Mirror: db/sql/9492_wh_store_header_and_radar_door.sql (kept identical).
--   1. 3822 (warehouse lots) rewrites wh_create_movement as a whole text, after 1594 had patched its header insert in place (store_id from wh_movement_store()).
--      The patch is applied again to the new text, with the same marker (wh_movement_store), only when wh_movement_store() exists. Nothing changes on a database without 1594.
--   2. expiry_radar_notify (app-granted, writes notices) gets an in-body door: a signed-in actor, or the signed expiry_radar job. Nothing else may call it.
--      Patched into the stored text, idempotent (marker: the error text).
-- No table, no grant, no permission key.

DO $m$
DECLARE def text;
  old1 text := $a$is_global, created_by, sequence_key)$a$;
  new1 text := $a$is_global, created_by, sequence_key, store_id)$a$;
  old2 text := $a$rec.is_global, public.app_actor(), seq) RETURNING id INTO mid;$a$;
  new2 text := $a$rec.is_global, public.app_actor(), seq, public.wh_movement_store()) RETURNING id INTO mid;$a$;
BEGIN
  IF to_regprocedure('public.wh_movement_store()') IS NOT NULL THEN
    def := pg_get_functiondef('public.wh_create_movement(text,uuid,jsonb,jsonb)'::regprocedure);
    IF position('wh_movement_store' IN def) = 0 THEN
      IF position(old1 IN def) = 0 OR position(old2 IN def) = 0 THEN RAISE EXCEPTION 'wh_create_movement(): the header insert of wh_movements was not found'; END IF;
      EXECUTE replace(replace(def, old1, new1), old2, new2);
    END IF;
  END IF;
END $m$;

DO $d$
DECLARE def text; head_ text; pos_ int;
  gate text := E'\n  -- grant-gate: a signed-in actor, or the signed expiry_radar job; nothing else.\n  IF public.app_actor() IS NULL AND public.app_ctx_get(''job_name'') IS DISTINCT FROM ''expiry_radar'' THEN\n    RAISE EXCEPTION ''expiry_radar_notify: sign in or job context required'' USING ERRCODE = ''insufficient_privilege'';\n  END IF;';
BEGIN
  def := pg_get_functiondef('public.expiry_radar_notify(date)'::regprocedure);
  IF position('expiry_radar_notify: sign in or job context required' IN def) = 0 THEN
    pos_ := position(E'\nBEGIN\n' IN substr(def, position('$function$' IN def)));
    IF pos_ = 0 THEN RAISE EXCEPTION 'expiry_radar_notify(): no body start to patch'; END IF;
    pos_ := position('$function$' IN def) - 1 + pos_ + length(E'\nBEGIN') - 1;
    EXECUTE substr(def, 1, pos_) || gate || substr(def, pos_ + 1);
  END IF;
END $d$;
