-- 4284_presence_entity_check (contract 0.15.4284): links and relations gap 29. The soft "… is editing" notice took any uuid as
-- entity_id for kind record or task: nothing checked that the entity exists or that the caller can see it. Mirror:
-- apps/api/prisma/migrations/4284_presence_entity_check/migration.sql (kept identical).
--
-- Additive, no schema. edit_presence_ping and edit_presence_list now answer 404 not_found when the entity does not exist or is not
-- visible to the caller, under the same predicates the data itself uses: the row security of register_records (app_region_read) and the
-- task reads of 0015 (app_region_check). One answer covers both cases, so the call cannot probe whether an id exists.
-- edit_presence_stop is unchanged: it removes only the caller's own row, so it stays an unconditional no-op cleanup (a row of an entity
-- that went away must still fade out at once). CREATE OR REPLACE keeps the owner and the grants of 0345. No grant, role, permission,
-- visibility or audit change.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Heartbeat: the entity must exist and be visible to the caller
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION edit_presence_ping(p_kind text, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  IF NOT (CASE p_kind
    WHEN 'record' THEN EXISTS (SELECT 1 FROM public.register_records r WHERE r.id = p_entity AND public.app_region_read(r.is_global, r.region_id))
    WHEN 'task' THEN EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_entity AND public.app_region_check(t.region_id))
    ELSE false END) THEN
    RAISE EXCEPTION 'edit presence: entity not found or not visible';
  END IF;
  DELETE FROM public.record_edit_presence p WHERE p.seen_at < now() - interval '2 minutes';
  INSERT INTO public.record_edit_presence (user_id, entity_kind, entity_id) VALUES (a, p_kind, p_entity)
  ON CONFLICT (user_id, entity_kind, entity_id) DO UPDATE SET seen_at = now();
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The other current editors: the same check (now plpgsql so the refusal can raise)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION edit_presence_list(p_kind text, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (CASE p_kind
    WHEN 'record' THEN EXISTS (SELECT 1 FROM public.register_records r WHERE r.id = p_entity AND public.app_region_read(r.is_global, r.region_id))
    WHEN 'task' THEN EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_entity AND public.app_region_check(t.region_id))
    ELSE false END) THEN
    RAISE EXCEPTION 'edit presence: entity not found or not visible';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'display_name', u.display_name, 'employee_id', btrim(u.employee_id), 'since', p.started_at) ORDER BY p.started_at), '[]'::jsonb)
          FROM public.record_edit_presence p JOIN public.users u ON u.id = p.user_id
          WHERE p.entity_kind = p_kind AND p.entity_id = p_entity AND p.user_id <> public.sv_actor() AND p.seen_at > now() - interval '2 minutes');
END $$;
