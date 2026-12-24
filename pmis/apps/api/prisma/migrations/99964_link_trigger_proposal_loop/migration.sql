-- 99964_link_trigger_proposal_loop: close the link-trigger proposal loop.
-- Mirror: db/sql/99964_link_trigger_proposal_loop.sql (kept byte-identical to
-- prisma/migrations/99964_link_trigger_proposal_loop/migration.sql).
--
-- What already exists and is NOT rebuilt: link_triggers_run() proposes only
-- (0629, per-proposal notification dedupe 8012), the proposal shows in the
-- caller's Link proposals inbox and is mirrored behind steering_* by the
-- 9919 trigger (steering_submissions/decisions + steering_proposal_links),
-- and applying it makes a NEW version through the register service (the
-- approved record is never written in place) then closes the proposal once
-- through link_trigger_proposal_close().
--
-- The one missing link: closing an applied proposal emitted no automation
-- event, so no flow could react to the applied change and nothing proved
-- the loop ends. This migration redefines link_trigger_proposal_close()
-- with its 0629 body unchanged except: on 'applied' it emits exactly one
-- event through the one intake door automation_emit_event (4297/4298),
-- deduped by the proposal id, carrying the OPS-01 envelope
-- (origin_actor 'link_trigger', actor = the approver, correlation_id = the
-- proposal id, hop_depth 0) so the echo guard of #4380 suppresses any
-- re-entry of the same actor in the same correlation. A dismissed proposal
-- emits nothing. The close-once guard plus the dedupe key make a second
-- event impossible; the applied value also ends link_trigger_pending()
-- matching, so the run proposes nothing again (no echo proposal).
-- Additive and idempotent: no table, no policy, no new setting.

CREATE OR REPLACE FUNCTION public.link_trigger_proposal_close(p_id uuid, p_status text, p_new_record uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); p public.link_trigger_proposals%ROWTYPE; g public.register_records%ROWTYPE; n public.register_records%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('applied', 'dismissed') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'applied or dismissed')))); END IF;
  SELECT * INTO p FROM public.link_trigger_proposals x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such proposal.')); END IF;
  SELECT * INTO g FROM public.register_records x WHERE x.id = p.target_record;
  IF NOT (public.app_actor_is_admin('settings', 'edit') OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.target_register, g.region_id) e WHERE e.user_id = a)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such proposal.'));
  END IF;
  IF p.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The proposal is closed already.')); END IF;
  IF p_status = 'applied' THEN
    SELECT * INTO n FROM public.register_records x WHERE x.id = p_new_record;
    IF NOT FOUND OR n.entity_id <> p.target_entity OR n.supersedes_id IS DISTINCT FROM p.target_record OR n.state <> 'entry' OR n.created_by IS DISTINCT FROM a
       OR coalesce(n.data ->> p.target_field, '') <> p.after_value THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/new_record', 'code', 'invalid',
        'message', 'The new version must be yours, in entry, made from the target record and carry the proposed value.'))));
    END IF;
  END IF;
  UPDATE public.link_trigger_proposals x SET status = p_status, new_record = CASE WHEN p_status = 'applied' THEN p_new_record END, closed_at = now(), closed_by = a WHERE x.id = p_id;
  PERFORM public.log_audit_write('link_trigger_proposal_' || p_status, 'link_trigger_proposal', p_id::text,
    jsonb_build_object('field', p.target_field, 'value', p.before_value), jsonb_build_object('field', p.target_field, 'value', p.after_value, 'new_record', p_new_record), 'Proposal of a link trigger');
  IF p_status = 'applied' THEN
    -- Exactly one Outbox event for the applied change (99964): the one
    -- intake door dedupes on the proposal id, and the envelope lets the
    -- OPS-01 echo guard suppress re-entry in this correlation.
    PERFORM public.automation_emit_event('link_trigger', 'proposal_applied',
      jsonb_build_object(
        'proposal_id', p.id, 'trigger_id', p.trigger_id,
        'register_key', p.target_register, 'record_id', p_new_record,
        'target_record', p.target_record, 'target_entity', p.target_entity,
        'target_field', p.target_field,
        'origin_actor', 'link_trigger', 'actor', a::text,
        'correlation_id', p.id::text, 'hop_depth', 0,
        'occurrence_key', 'link_trigger_proposal:' || p.id::text || ':applied',
        'label_en', 'Link trigger proposal applied: ' || p.target_register || '.' || p.target_field,
        'label_ar', 'طُبّق مقترح مشغّل الربط: ' || p.target_register || '.' || p.target_field,
        'link', '/link-proposals'),
      'link_trigger_proposal:' || p.id::text || ':applied');
  END IF;
  RETURN jsonb_build_object('id', p_id, 'status', p_status);
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.link_trigger_proposal_close(uuid, text, uuid) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.link_trigger_proposal_close(uuid, text, uuid) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.link_trigger_proposal_close(uuid, text, uuid) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.link_trigger_proposal_close(uuid, text, uuid) TO sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.link_trigger_proposal_close(uuid, text, uuid) TO sham_app';
  END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('link_trigger_proposal_loop_applied', 'workflow', NULL,
  jsonb_build_object('event', 'link_trigger.proposal_applied', 'dedupe', 'link_trigger_proposal:<id>:applied'),
  'Applying a link-trigger proposal emits exactly one deduped Outbox event with the echo-guard envelope (migration 99964).');
