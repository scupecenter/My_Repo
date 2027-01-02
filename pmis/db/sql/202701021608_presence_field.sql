-- 202701021608_presence_field: Who is working, the field-level phase (spec docs/plans/specs/who-is-working.md; contract 0.15.1381).
-- Advisory only: nothing is locked, hidden or widened. A reader sees only the field code of a record they could already open.
--   1. record_edit_presence gains field_code (null = the whole record): the field the editor is on. A register grid cell edit
--      pings it; a drawer edit stays whole-record.
--   2. edit_presence_ping(text, uuid, text): replaces the 2-arg ping (the default keeps every old call valid); the roster
--      edit_presence_register and the record list edit_presence_list return the field with each editor.
-- No grant, role, permission, visibility or audit change. Mirror: apps/api/prisma/migrations/202701021608_presence_field/migration.sql (kept identical).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The field the editor is on (null = the whole record)
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE record_edit_presence ADD COLUMN field_code text;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The heartbeat carries the field (replaced: a 2-arg overload next to a defaulted 3-arg one would be ambiguous)
-- ---------------------------------------------------------------------------------------------------------------------
DROP FUNCTION edit_presence_ping(text, uuid);
CREATE FUNCTION edit_presence_ping(p_kind text, p_entity uuid, p_field text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  DELETE FROM public.record_edit_presence p WHERE p.seen_at < now() - interval '2 minutes';
  INSERT INTO public.record_edit_presence (user_id, entity_kind, entity_id, field_code) VALUES (a, p_kind, p_entity, p_field)
  ON CONFLICT (user_id, entity_kind, entity_id) DO UPDATE SET seen_at = now(), field_code = EXCLUDED.field_code;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The reads return the field
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION edit_presence_list(p_kind text, p_entity uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'display_name', u.display_name, 'employee_id', btrim(u.employee_id), 'since', p.started_at, 'field', p.field_code) ORDER BY p.started_at), '[]'::jsonb)
  FROM public.record_edit_presence p JOIN public.users u ON u.id = p.user_id
  WHERE p.entity_kind = p_kind AND p.entity_id = p_entity AND p.user_id <> public.sv_actor() AND p.seen_at > now() - interval '2 minutes'
$$;

CREATE OR REPLACE FUNCTION edit_presence_register(p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id,
           'display_name', u.display_name,
           'employee_id', btrim(u.employee_id),
           'record_id', r.id,
           'record_label', public.reg_label(r.id),
           'since', p.started_at,
           -- away: no real activity inside the presence window (the same 5 minutes as Online now; logs PRESENCE_MINUTES)
           'away', NOT EXISTS (SELECT 1 FROM public.user_sessions s
                               WHERE s.user_id = p.user_id AND s.revoked_at IS NULL AND s.expires_at > now()
                                 AND s.last_activity_at > now() - interval '5 minutes')),
           -- the field the editor is on (0.15.1381); null = the whole record
           'field', p.field_code
         ORDER BY p.started_at), '[]'::jsonb)
  FROM public.record_edit_presence p
  JOIN public.register_records r ON r.id = p.entity_id AND p.entity_kind = 'record' AND r.register_key = p_key
  JOIN public.users u ON u.id = p.user_id
  WHERE p.user_id <> public.sv_actor()
    AND p.seen_at > now() - interval '2 minutes'
    AND public.app_region_read(r.is_global, r.region_id)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Ownership and grants (0166 pattern): the replaced ping needs its grants again; the OR REPLACE reads keep theirs.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  ALTER FUNCTION edit_presence_ping(text, uuid, text) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION edit_presence_ping(text, uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION edit_presence_ping(text, uuid, text) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION edit_presence_ping(text, uuid, text) TO sham_app;
  END IF;
END $$;
