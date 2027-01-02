-- 9919_manual_links_steering_proposals_absence_delegation: three gaps, one carrier.
-- Mirror: db/sql/9919_manual_links_steering_proposals_absence_delegation.sql (kept byte-identical).
-- Number: 9919 is free on main and in the reservation ledger; it sorts after
-- 0140 (absences), 0560 (structure proposals), 0629 (link triggers), 0921/0922
-- (entity kinds / record links), 12340 (steering_*) and 2895 (message task
-- proposals) in lexicographic order, and before the 9979/9997/9998 sweeps.
--
-- 1. MANUAL RECORD LINKS. record_links (0922) was a derived mirror only: the
--    'manual' source existed in the link_types CHECK but no type was seeded and
--    no door wrote a manual row. This seeds the 'manual' link type
--    (source='manual'), adds created_by/reason to record_links, and adds the
--    create/delete doors. A manual link may join any two active entity kinds;
--    the caller must hold the edit right of BOTH ends' modules for both ends'
--    regions (the module of a register record is its register's module, the
--    same rule record_links_of reads with), both ends must exist, a reason is
--    required when the setting says so, and every create/delete is audited.
--    The derived sync (9472) deletes only link_type='register_field', so a
--    manual row is never swept away. register_link_coverage() proves the
--    register coverage: every active register definition is covered when the
--    manual type is active (any register record links to any other) and the
--    declared register_links counts are reported beside it, never hidden.
--    Settings: relations.manual_links (enabled, require_reason, allow_delete,
--    max_links_per_record), saved through relations_manual_links_settings_save.
--
-- 2. ORPHAN PROPOSALS BEHIND steering_*. #4270 (12623) mirrors the nine legacy
--    committee/decision tables; it does not cover structure_proposals (0560),
--    message_task_proposals (2895) or link_trigger_proposals (0629). Those
--    three are mirrored here into steering_submissions / steering_decisions by
--    trigger, idempotently, with their own link ledger
--    (steering_proposal_links) so nothing of 12623 is duplicated or widened:
--    whichever of the two carriers merges first, the other still applies
--    (origin_source/origin_ref and their unique indexes are created
--    IF NOT EXISTS with the same names 12623 uses, and the default committee
--    is the same 'unified-steering' committee, found by code). The source
--    tables keep their own doors and decisions; the steering row is the one
--    reference a reader follows. No private payload is copied: a message
--    proposal mirrors without its title/body unless the setting opts in, a
--    structure proposal without its reason/items, a link-trigger proposal
--    without its before/after values. Settings: steering.proposal_mirror
--    (enabled, per-source switches, include_message_title), saved through
--    steering_proposal_mirror_settings_save; steering_proposal_mirror_status()
--    and steering_proposal_mirror_backfill(reason) are the proof/backfill doors.
--
-- 3. ABSENCE -> APPROVAL DELEGATION. absences (0140) and delegations (0009)
--    were separate: recording an absence moved nothing. A trigger on absences
--    now creates the approval delegation the settings describe
--    (absence.delegation: enabled, delegate_source standin_map/fixed/lead,
--    standins map, fixed_delegate_user_id, scope approvals/full/grants,
--    module_codes, grants, region_mode user_regions/all/region_codes,
--    allow_redelegate, notify switches), links it in absence_delegations,
--    revokes and replaces it when the absence changes, revokes it when the
--    absence is deleted, and absence_delegation_tick() (hourly job
--    absence_delegation) notifies expiry once and backfills absences recorded
--    before the switch was turned on. Creation, cancellation and expiry each
--    notify the delegate, the absent person and the recorder (per settings)
--    and are audited. The delegation itself is an ordinary delegations row
--    (from the absent person to the delegate, valid for the absence window),
--    so every existing delegation reader and check applies unchanged. The
--    delegation row itself is written only through the identity-owner door
--    idm_absence_delegation_create / _revoke below (008: delegations are
--    identity tables, written only by idm_* functions of the identity owner;
--    the definer trigger never writes them directly), and the beneficiary
--    backstop accepts that door only against the absence_delegations link
--    the sync wrote first.
--
-- Additive and safe to repeat. No existing door, grant or policy is widened:
-- the new tables are RLS-forced with named-role policies only, the app role
-- gets no write on them, and every writing definer function checks its caller
-- (or carries the grant-gate comment of a trigger/internal helper).

SELECT set_config('app.region_ids', '*', true);

-- ===========================================================================
-- 1. Manual record links
-- ===========================================================================

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('relations.manual_links',
   '{"enabled":true,"require_reason":true,"allow_delete":true,"max_links_per_record":500,"version":0}'::jsonb,
   'Manual record links (migration 9919): a person links any two records by hand from the entity page; switches for the feature, the reason, deletion and the per-record cap.',
   now()),
  ('steering.proposal_mirror',
   '{"enabled":true,"structure_proposals":true,"message_task_proposals":true,"link_trigger_proposals":true,"include_message_title":false,"version":0}'::jsonb,
   'Orphan proposal mirror (migration 9919): structure, message-task and link-trigger proposals mirrored behind steering_*; the message title is never copied unless include_message_title is on.',
   now()),
  ('absence.delegation',
   '{"enabled":true,"delegate_source":"lead","fixed_delegate_user_id":null,"standins":{},"scope":"approvals","module_codes":[],"grants":[],"region_mode":"user_regions","region_codes":[],"allow_redelegate":false,"notify_created":true,"notify_cancelled":true,"notify_expired":true,"version":0}'::jsonb,
   'Absence approval delegation (migration 9919): recording an absence creates the approval delegation these settings describe, for the absence window, with creation/cancellation/expiry notices.',
   now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('relations.manual_links', 'relations', 'object',
   '{"enabled":true,"require_reason":true,"allow_delete":true,"max_links_per_record":500,"version":0}'::jsonb,
   'relations_manual_links_settings_save', '/settings/registry',
   'Manual record links (migration 9919): enabled, require_reason, allow_delete and the per-record cap for hand-made links between records.',
   'manual links (9919): key seeded by this migration, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","require_reason","allow_delete","max_links_per_record","version"]}'::jsonb,
   '{"control":"json","section":"data/registry","label_en":"Manual record links","label_ar":"روابط السجلات اليدوية","order":141}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/entities","en":"Entity page","ar":"صفحة الكيان"}]'::jsonb),
  ('steering.proposal_mirror', 'steering', 'object',
   '{"enabled":true,"structure_proposals":true,"message_task_proposals":true,"link_trigger_proposals":true,"include_message_title":false,"version":0}'::jsonb,
   'steering_proposal_mirror_settings_save', '/settings/registry',
   'Orphan proposal mirror (migration 9919): structure, message-task and link-trigger proposals behind steering_*; per-source switches, message title opt-in.',
   'steering proposal mirror (9919): key seeded by this migration, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","structure_proposals","message_task_proposals","link_trigger_proposals","include_message_title","version"]}'::jsonb,
   '{"control":"json","section":"steering","label_en":"Proposal mirror behind steering","label_ar":"مرآة المقترحات خلف اللجنة التوجيهية","order":142}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/steering-committee","en":"Steering committee screen","ar":"شاشة اللجنة التوجيهية"}]'::jsonb),
  ('absence.delegation', 'absence', 'object',
   '{"enabled":true,"delegate_source":"lead","fixed_delegate_user_id":null,"standins":{},"scope":"approvals","module_codes":[],"grants":[],"region_mode":"user_regions","region_codes":[],"allow_redelegate":false,"notify_created":true,"notify_cancelled":true,"notify_expired":true,"version":0}'::jsonb,
   'absence_delegation_settings_save', '/settings/registry',
   'Absence approval delegation (migration 9919): who covers approvals during an absence (stand-in map, fixed person or the lead), the scope, the regions and the notices.',
   'absence delegation (9919): key seeded by this migration, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","delegate_source","scope","region_mode","version"]}'::jsonb,
   '{"control":"json","section":"data/registry","label_en":"Absence approval delegation","label_ar":"تفويض اعتمادات الغياب","order":143}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/absence","en":"Absence screen","ar":"شاشة الغياب"},{"surface":"web","route":"/delegation","en":"Delegation screen","ar":"شاشة التفويض"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.relations_manual_links_cfg() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', true, 'require_reason', true, 'allow_delete', true,
                            'max_links_per_record', 500, 'version', 0)
    || coalesce((SELECT value FROM public.settings WHERE key = 'relations.manual_links'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.steering_proposal_mirror_cfg() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', true, 'structure_proposals', true, 'message_task_proposals', true,
                            'link_trigger_proposals', true, 'include_message_title', false, 'version', 0)
    || coalesce((SELECT value FROM public.settings WHERE key = 'steering.proposal_mirror'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.absence_delegation_cfg() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', true, 'delegate_source', 'lead', 'fixed_delegate_user_id', NULL,
                            'standins', '{}'::jsonb, 'scope', 'approvals', 'module_codes', '[]'::jsonb,
                            'grants', '[]'::jsonb, 'region_mode', 'user_regions', 'region_codes', '[]'::jsonb,
                            'allow_redelegate', false, 'notify_created', true, 'notify_cancelled', true,
                            'notify_expired', true, 'version', 0)
    || coalesce((SELECT value FROM public.settings WHERE key = 'absence.delegation'), '{}'::jsonb)
$$;

-- One settings save shape for the three keys: settings edit, reason, unknown
-- keys and wrong-typed switches refused, version bumped, before/after audited.
CREATE OR REPLACE FUNCTION public.manual_steering_absence_settings_save(
  p_key text, p_body jsonb, p_reason text, p_allowed text[], p_switches text[]) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); before_cfg jsonb; after_cfg jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The settings body is an object.'));
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) k WHERE NOT (k = ANY (p_allowed))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown setting for ' || p_key || '.'));
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(p_body) e
              WHERE e.key = ANY (p_switches) AND jsonb_typeof(e.value) <> 'boolean') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Switches of ' || p_key || ' are true or false.'));
  END IF;
  before_cfg := CASE p_key
    WHEN 'relations.manual_links' THEN public.relations_manual_links_cfg()
    WHEN 'steering.proposal_mirror' THEN public.steering_proposal_mirror_cfg()
    ELSE public.absence_delegation_cfg() END;
  after_cfg := before_cfg || p_body
    || jsonb_build_object('version', coalesce((before_cfg ->> 'version')::int, 0) + 1);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES (p_key, after_cfg, 'Saved through the 9919 settings door.', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  PERFORM public.log_audit_write('settings_save_9919', 'setting', p_key, before_cfg, after_cfg, btrim(p_reason));
  RETURN after_cfg;
END $$;

CREATE OR REPLACE FUNCTION public.relations_manual_links_settings_save(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_body ? 'max_links_per_record'
     AND (jsonb_typeof(p_body -> 'max_links_per_record') <> 'number'
          OR (p_body ->> 'max_links_per_record') !~ '^[0-9]{1,5}$'
          OR (p_body ->> 'max_links_per_record')::int NOT BETWEEN 1 AND 10000) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'max_links_per_record is a whole number 1 to 10000.'));
  END IF;
  cfg := public.manual_steering_absence_settings_save('relations.manual_links', p_body, p_reason,
    ARRAY['enabled', 'require_reason', 'allow_delete', 'max_links_per_record'],
    ARRAY['enabled', 'require_reason', 'allow_delete']);
  RETURN jsonb_build_object('settings', cfg);
END $$;

CREATE OR REPLACE FUNCTION public.steering_proposal_mirror_settings_save(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.manual_steering_absence_settings_save('steering.proposal_mirror', p_body, p_reason,
    ARRAY['enabled', 'structure_proposals', 'message_task_proposals', 'link_trigger_proposals', 'include_message_title'],
    ARRAY['enabled', 'structure_proposals', 'message_task_proposals', 'link_trigger_proposals', 'include_message_title']);
  RETURN jsonb_build_object('settings', cfg);
END $$;

CREATE OR REPLACE FUNCTION public.absence_delegation_settings_save(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; g jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_body ? 'delegate_source' AND coalesce(p_body ->> 'delegate_source', '') NOT IN ('lead', 'fixed', 'standin_map') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'delegate_source is lead, fixed or standin_map.'));
  END IF;
  IF p_body ? 'scope' AND coalesce(p_body ->> 'scope', '') NOT IN ('approvals', 'full', 'grants') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'scope is approvals, full or grants.'));
  END IF;
  IF p_body ? 'region_mode' AND coalesce(p_body ->> 'region_mode', '') NOT IN ('user_regions', 'all', 'region_codes') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'region_mode is user_regions, all or region_codes.'));
  END IF;
  IF p_body ? 'fixed_delegate_user_id' AND p_body -> 'fixed_delegate_user_id' <> 'null'::jsonb
     AND coalesce(p_body ->> 'fixed_delegate_user_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'fixed_delegate_user_id is a user id or null.'));
  END IF;
  IF p_body ? 'standins' AND jsonb_typeof(p_body -> 'standins') <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'standins is an object of user id to user id.'));
  END IF;
  IF p_body ? 'module_codes' AND jsonb_typeof(p_body -> 'module_codes') <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'module_codes is an array of module keys.'));
  END IF;
  IF p_body ? 'region_codes' AND jsonb_typeof(p_body -> 'region_codes') <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'region_codes is an array of region numbers.'));
  END IF;
  IF p_body ? 'grants' THEN
    IF jsonb_typeof(p_body -> 'grants') <> 'array' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'grants is an array of {module, action}.'));
    END IF;
    FOR g IN SELECT * FROM jsonb_array_elements(p_body -> 'grants') LOOP
      IF coalesce(g ->> 'module', '') !~ '^[a-z][a-z0-9_.]{0,60}$'
         OR coalesce(g ->> 'action', '') NOT IN ('view', 'create', 'edit', 'delete', 'approve', 'export', 'import', 'download_documents', 'view_audit', 'administer', 'draft', 'edit_definition', 'publish', 'propose_data', 'approve_data') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Each grant is {module, action} with a known action.'));
      END IF;
    END LOOP;
  END IF;
  cfg := public.manual_steering_absence_settings_save('absence.delegation', p_body, p_reason,
    ARRAY['enabled', 'delegate_source', 'fixed_delegate_user_id', 'standins', 'scope', 'module_codes',
          'grants', 'region_mode', 'region_codes', 'allow_redelegate',
          'notify_created', 'notify_cancelled', 'notify_expired'],
    ARRAY['enabled', 'allow_redelegate', 'notify_created', 'notify_cancelled', 'notify_expired']);
  RETURN jsonb_build_object('settings', cfg);
END $$;

-- The manual type and the hand-made row's own columns.
INSERT INTO public.link_types (code, name_en, name_ar, from_kind, to_kind, source, sort_order)
VALUES ('manual', 'Manual link', 'رابط يدوي', 'register_record', 'register_record', 'manual', 20)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.record_links ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.record_links ADD COLUMN IF NOT EXISTS reason text;
COMMENT ON COLUMN public.record_links.created_by IS '9919: who made a manual link; NULL on derived rows.';
COMMENT ON COLUMN public.record_links.reason IS '9919: why a manual link was made; NULL on derived rows.';

-- May the actor use one end of a link with an action? The end must exist
-- (entity_ref), its module is the register module for a register record and
-- the entity-kind module otherwise, and the actor's regions for that module
-- and action must cover the end's region (a region-less end needs the module
-- at all). This is the write-side twin of the record_links_of read rule.
CREATE OR REPLACE FUNCTION public.record_link_end_ok(p_kind text, p_id uuid, p_action text) RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e record; modk text; regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  SELECT * INTO e FROM public.entity_ref(p_kind, p_id);
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT coalesce(d.module_key, k.module_key) INTO modk
    FROM public.entity_kinds k
    LEFT JOIN LATERAL (SELECT r.register_key FROM public.register_records r
                        WHERE p_kind = 'register_record' AND r.entity_id = p_id
                        ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1) rr ON true
    LEFT JOIN public.register_definitions d ON d.register_key = rr.register_key
   WHERE k.kind = p_kind AND k.is_active;
  IF modk IS NULL THEN RETURN false; END IF;
  regs := public.wf_actor_regions(modk, p_action::"PermissionAction");
  IF regs IS NULL THEN RETURN true; END IF;
  IF cardinality(regs) = 0 THEN RETURN false; END IF;
  RETURN e.region_id IS NULL OR e.region_id = ANY (regs);
END $$;

CREATE OR REPLACE FUNCTION public.record_link_manual_json(p_id uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', l.id, 'link_type', l.link_type, 'source', t.source,
    'from_kind', l.from_kind, 'from_id', l.from_id, 'to_kind', l.to_kind, 'to_id', l.to_id,
    'source_ref', l.source_ref, 'created_by', l.created_by, 'reason', l.reason, 'created_at', l.created_at)
  FROM public.record_links l JOIN public.link_types t ON t.code = l.link_type WHERE l.id = p_id
$$;

CREATE OR REPLACE FUNCTION public.record_link_manual_create(
  p_from_kind text, p_from_id uuid, p_to_kind text, p_to_id uuid, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cfg jsonb := public.relations_manual_links_cfg(); lid uuid; n integer;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Manual record links are switched off in Settings.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.link_types WHERE code = 'manual' AND source = 'manual' AND is_active) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The manual link type is inactive in Settings > Registers > Link types.'));
  END IF;
  IF coalesce((cfg ->> 'require_reason')::boolean, true) THEN
    PERFORM public.calc_require_reason(p_reason);
  ELSIF p_reason IS NOT NULL AND char_length(btrim(p_reason)) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The reason is at most 1000 characters.'));
  END IF;
  IF p_from_kind = p_to_kind AND p_from_id = p_to_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A record does not link to itself.'));
  END IF;
  -- Both ends: edit right of each end's module for each end's region. A
  -- missing or unreadable end answers the same not_found, never a leak.
  IF NOT public.record_link_end_ok(p_from_kind, p_from_id, 'edit')
     OR NOT public.record_link_end_ok(p_to_kind, p_to_id, 'edit') THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'One end of the link does not exist or is not yours to edit.'));
  END IF;
  SELECT count(*) INTO n FROM public.record_links
   WHERE (from_kind = p_from_kind AND from_id = p_from_id) OR (to_kind = p_from_kind AND to_id = p_from_id);
  IF n >= coalesce((cfg ->> 'max_links_per_record')::int, 500) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'This record already holds the maximum number of links from Settings.'));
  END IF;
  INSERT INTO public.record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref, created_by, reason)
  VALUES ('manual', p_from_kind, p_from_id, p_to_kind, p_to_id, 'manual', a, nullif(btrim(coalesce(p_reason, '')), ''))
  ON CONFLICT (link_type, from_kind, from_id, to_kind, to_id, source_ref) DO NOTHING
  RETURNING id INTO lid;
  IF lid IS NULL THEN
    SELECT id INTO lid FROM public.record_links
     WHERE link_type = 'manual' AND from_kind = p_from_kind AND from_id = p_from_id
       AND to_kind = p_to_kind AND to_id = p_to_id AND source_ref = 'manual';
    RETURN public.record_link_manual_json(lid) || jsonb_build_object('already_existed', true);
  END IF;
  PERFORM public.log_audit_write('record_link_manual_create', 'record_link', lid::text, NULL,
    public.record_link_manual_json(lid), nullif(btrim(coalesce(p_reason, '')), ''));
  RETURN public.record_link_manual_json(lid) || jsonb_build_object('already_existed', false);
END $$;

CREATE OR REPLACE FUNCTION public.record_link_manual_delete(p_id uuid, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cfg jsonb := public.relations_manual_links_cfg();
        l public.record_links%ROWTYPE; before jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) OR NOT coalesce((cfg ->> 'allow_delete')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Deleting manual record links is switched off in Settings.'));
  END IF;
  IF coalesce((cfg ->> 'require_reason')::boolean, true) THEN
    PERFORM public.calc_require_reason(p_reason);
  END IF;
  SELECT * INTO l FROM public.record_links WHERE id = p_id AND link_type = 'manual';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such manual link.')); END IF;
  IF NOT public.record_link_end_ok(l.from_kind, l.from_id, 'edit')
     OR NOT public.record_link_end_ok(l.to_kind, l.to_id, 'edit') THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'One end of the link does not exist or is not yours to edit.'));
  END IF;
  before := public.record_link_manual_json(p_id);
  DELETE FROM public.record_links WHERE id = p_id;
  PERFORM public.log_audit_write('record_link_manual_delete', 'record_link', p_id::text, before, NULL,
    nullif(btrim(coalesce(p_reason, '')), ''));
  RETURN before || jsonb_build_object('deleted', true);
END $$;

-- The link reader (0922) now also names a hand-made row: its source, its
-- own id and who made it, so the entity page can offer deletion of exactly
-- the manual rows without a second matching read. Same invoker rule, same
-- both-ends readability, same fields otherwise; CREATE OR REPLACE keeps the
-- owner and the EXECUTE grant of 0922.
CREATE OR REPLACE FUNCTION public.record_links_of(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(o ORDER BY o ->> 'type_order', o ->> 'label'), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'link_type', t.code, 'link_name_en', t.name_en, 'link_name_ar', t.name_ar, 'type_order', lpad(t.sort_order::text, 6, '0'),
      'direction', CASE WHEN l.from_kind = p_kind AND l.from_id = p_id THEN 'out' ELSE 'in' END,
      'source_ref', l.source_ref, 'source', t.source,
      'manual_link_id', CASE WHEN l.link_type = 'manual' THEN l.id END,
      'created_by', l.created_by,
      'kind', e.kind, 'id', e.id, 'label', e.label, 'state', e.state, 'site_id', e.site_id, 'region_id', e.region_id,
      'register_key', rr.register_key, 'is_global', coalesce(rr.is_global, false),
      'module_key', coalesce(d.module_key, k.module_key),
      'href', CASE WHEN e.href IS NULL THEN NULL ELSE replace(e.href, '{register_key}', coalesce(rr.register_key, '')) END) AS o
    FROM public.record_links l
    JOIN public.link_types t ON t.code = l.link_type AND t.is_active
    JOIN LATERAL (SELECT CASE WHEN l.from_kind = p_kind AND l.from_id = p_id THEN l.to_kind ELSE l.from_kind END AS ok,
                          CASE WHEN l.from_kind = p_kind AND l.from_id = p_id THEN l.to_id ELSE l.from_id END AS oid) x ON true
    JOIN public.entity_kinds k ON k.kind = x.ok AND k.is_active
    JOIN LATERAL public.entity_ref(x.ok, x.oid) e ON true
    LEFT JOIN LATERAL (SELECT r.register_key, r.is_global FROM public.register_records r WHERE x.ok = 'register_record' AND r.entity_id = x.oid
                        ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1) rr ON true
    LEFT JOIN public.register_definitions d ON d.register_key = rr.register_key
    WHERE (l.from_kind = p_kind AND l.from_id = p_id) OR (l.to_kind = p_kind AND l.to_id = p_id)
    LIMIT 500) s
$$;

-- Coverage proof of the registers in the link store: an active register is
-- covered when a record of it can link and be linked -- by a declared
-- register_links field (source or target) or by the manual type, which joins
-- any register record to any other. Declared counts ride along so a register
-- with no declared field is visible, never silently counted as declared.
CREATE OR REPLACE FUNCTION public.register_link_coverage() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE manual_on boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  manual_on := coalesce((public.relations_manual_links_cfg() ->> 'enabled')::boolean, true)
    AND EXISTS (SELECT 1 FROM public.link_types WHERE code = 'manual' AND source = 'manual' AND is_active);
  RETURN (
    WITH regs AS (
      SELECT d.register_key,
             (SELECT count(*) FROM public.register_links k WHERE k.is_active AND k.register_key = d.register_key) AS declared_out,
             (SELECT count(*) FROM public.register_links k WHERE k.is_active AND k.target_register = d.register_key) AS declared_in
        FROM public.register_definitions d
       WHERE coalesce(d.is_active, true)
    )
    SELECT jsonb_build_object(
      'manual_links_enabled', manual_on,
      'total_registers', (SELECT count(*) FROM regs),
      'enabled_registers', (SELECT count(*) FROM public.register_definitions WHERE coalesce(is_active, true) AND enabled),
      'covered_registers', (SELECT count(*) FROM regs WHERE manual_on OR declared_out + declared_in > 0),
      'declared_registers', (SELECT count(*) FROM regs WHERE declared_out + declared_in > 0),
      'uncovered', coalesce((SELECT jsonb_agg(register_key ORDER BY register_key) FROM regs
                              WHERE NOT manual_on AND declared_out + declared_in = 0), '[]'::jsonb),
      'registers', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'register_key', register_key, 'declared_out', declared_out, 'declared_in', declared_in,
          'covered', manual_on OR declared_out + declared_in > 0,
          'covered_by', CASE WHEN declared_out + declared_in > 0 AND manual_on THEN 'declared_and_manual'
                             WHEN declared_out + declared_in > 0 THEN 'declared'
                             WHEN manual_on THEN 'manual' ELSE 'none' END)
          ORDER BY register_key) FROM regs), '[]'::jsonb)));
END $$;

-- ===========================================================================
-- 2. Orphan proposals behind steering_*
-- ===========================================================================

ALTER TABLE public.structure_proposals ADD COLUMN IF NOT EXISTS steering_submission_id uuid;
ALTER TABLE public.structure_proposals ADD COLUMN IF NOT EXISTS steering_decision_id uuid;
ALTER TABLE public.message_task_proposals ADD COLUMN IF NOT EXISTS steering_submission_id uuid;
ALTER TABLE public.message_task_proposals ADD COLUMN IF NOT EXISTS steering_decision_id uuid;
ALTER TABLE public.link_trigger_proposals ADD COLUMN IF NOT EXISTS steering_submission_id uuid;
ALTER TABLE public.link_trigger_proposals ADD COLUMN IF NOT EXISTS steering_decision_id uuid;
ALTER TABLE public.steering_committees ADD COLUMN IF NOT EXISTS origin_source text;
ALTER TABLE public.steering_committees ADD COLUMN IF NOT EXISTS origin_ref text;
ALTER TABLE public.steering_submissions ADD COLUMN IF NOT EXISTS origin_source text;
ALTER TABLE public.steering_submissions ADD COLUMN IF NOT EXISTS origin_ref text;
ALTER TABLE public.steering_decisions ADD COLUMN IF NOT EXISTS origin_source text;
ALTER TABLE public.steering_decisions ADD COLUMN IF NOT EXISTS origin_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS steering_committees_origin_uq
  ON public.steering_committees (origin_source, origin_ref) WHERE origin_source IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS steering_submissions_origin_uq
  ON public.steering_submissions (origin_source, origin_ref) WHERE origin_source IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS steering_decisions_origin_uq
  ON public.steering_decisions (origin_source, origin_ref) WHERE origin_source IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.steering_proposal_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_table text NOT NULL CHECK (source_table IN ('structure_proposals', 'message_task_proposals', 'link_trigger_proposals')),
  source_id uuid NOT NULL,
  submission_id uuid NOT NULL REFERENCES public.steering_submissions (id) ON DELETE CASCADE,
  decision_id uuid REFERENCES public.steering_decisions (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_table, source_id)
);
CREATE INDEX IF NOT EXISTS steering_proposal_links_submission ON public.steering_proposal_links (submission_id);

-- The same default committee 12623 routes to, found by code so the two
-- carriers share it whichever merges first.
CREATE OR REPLACE FUNCTION public.steering_proposal_default_committee() RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal mirror helper; invoked only by the 9919 triggers and the admin-gated mirror doors, never a direct caller surface.
DECLARE cfg jsonb := coalesce((SELECT value FROM public.settings WHERE key = 'steering.unification'), '{}'::jsonb);
        cid uuid;
BEGIN
  SELECT id INTO cid FROM public.steering_committees
   WHERE code = coalesce(nullif(cfg ->> 'default_committee_code', ''), 'unified-steering');
  IF cid IS NULL THEN
    INSERT INTO public.steering_committees (code, name_en, name_ar, scope_kind, enabled, origin_source, origin_ref)
    VALUES (coalesce(nullif(cfg ->> 'default_committee_code', ''), 'unified-steering'),
            coalesce(nullif(cfg ->> 'default_committee_name_en', ''), 'Unified Steering Committee'),
            coalesce(nullif(cfg ->> 'default_committee_name_ar', ''), 'اللجنة التوجيهية الموحدة'),
            'global', true, 'steering_proposal_mirror', 'default')
    ON CONFLICT (code) DO UPDATE SET enabled = true
    RETURNING id INTO cid;
  END IF;
  RETURN cid;
END $$;

-- One mirrored proposal: upsert the submission, then its decision when the
-- source status is decided, then the link ledger row. Stage/outcome mapping
-- is the caller's; a withdrawn proposal keeps no live decision.
CREATE OR REPLACE FUNCTION public.steering_proposal_mirror_row(
  p_source text, p_source_id uuid, p_kind text, p_title text, p_summary text,
  p_presenter uuid, p_stage text, p_outcome text, p_decided_by uuid, p_decided_at timestamptz) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal mirror helper; invoked only by the 9919 triggers and the admin-gated mirror doors, never a direct caller surface.
DECLARE cid uuid; sid uuid; did uuid;
BEGIN
  IF p_presenter IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_presenter) THEN
    RETURN NULL;
  END IF;
  cid := public.steering_proposal_default_committee();
  INSERT INTO public.steering_submissions
    (committee_id, kind, title, summary, presenter_id, stage, origin_source, origin_ref)
  VALUES (cid, p_kind, left(p_title, 300), left(coalesce(p_summary, ''), 8000), p_presenter, p_stage,
          p_source, p_source_id::text)
  ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL
  DO UPDATE SET title = EXCLUDED.title, summary = EXCLUDED.summary,
                stage = EXCLUDED.stage, updated_at = now()
  RETURNING id INTO sid;
  IF p_outcome IS NOT NULL THEN
    INSERT INTO public.steering_decisions
      (submission_id, outcome, rationale, evidence_pack_sha256, decision_sha256,
       votes_snapshot, signed_by, signed_at, origin_source, origin_ref)
    VALUES (sid, p_outcome,
            left('Mirrored decision of ' || p_source || ' ' || p_source_id::text ||
                 '; the decision itself was made through that proposal''s own door.', 8000),
            encode(sha256(convert_to(p_source || '|' || p_source_id::text, 'UTF8')), 'hex'),
            encode(sha256(convert_to(p_source || '|' || p_source_id::text || '|' || p_outcome, 'UTF8')), 'hex'),
            '[]'::jsonb, p_decided_by, p_decided_at, p_source, p_source_id::text)
    ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL
    DO UPDATE SET outcome = EXCLUDED.outcome, signed_by = EXCLUDED.signed_by, signed_at = EXCLUDED.signed_at
    RETURNING id INTO did;
  ELSE
    DELETE FROM public.steering_decisions
     WHERE origin_source = p_source AND origin_ref = p_source_id::text;
    did := NULL;
  END IF;
  INSERT INTO public.steering_proposal_links (source_table, source_id, submission_id, decision_id)
  VALUES (p_source, p_source_id, sid, did)
  ON CONFLICT (source_table, source_id)
  DO UPDATE SET submission_id = EXCLUDED.submission_id, decision_id = EXCLUDED.decision_id, updated_at = now();
  RETURN sid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_structure_proposal(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal mirror helper; invoked only by the 9919 triggers and the admin-gated mirror doors, never a direct caller surface.
DECLARE r public.structure_proposals%ROWTYPE; cfg jsonb := public.steering_proposal_mirror_cfg();
        sid uuid; stage text; outcome text;
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true)
     OR NOT coalesce((cfg ->> 'structure_proposals')::boolean, true) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.structure_proposals WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  stage := CASE r.status WHEN 'pending' THEN 'pmo_review' WHEN 'reverted' THEN 'withdrawn' ELSE 'decided' END;
  outcome := CASE r.status WHEN 'applied' THEN 'approved' WHEN 'approved' THEN 'approved'
                           WHEN 'rejected' THEN 'rejected' ELSE NULL END;
  sid := public.steering_proposal_mirror_row('structure_proposals', r.id, 'change',
    'Register structure proposal: ' || r.register_key,
    'Structure proposal for register ' || r.register_key || ' (' || r.source || ', ' ||
      coalesce(jsonb_array_length(r.items), 0) || ' items, status ' || r.status ||
      '). Decided through Settings > Registers > Structure; reason and items stay there.',
    r.submitted_by, stage, outcome, r.decided_by, r.decided_at);
  IF sid IS NOT NULL THEN
    UPDATE public.structure_proposals
       SET steering_submission_id = sid,
           steering_decision_id = (SELECT decision_id FROM public.steering_proposal_links
                                    WHERE source_table = 'structure_proposals' AND source_id = r.id)
     WHERE id = r.id;
  END IF;
  RETURN sid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_message_task_proposal(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal mirror helper; invoked only by the 9919 triggers and the admin-gated mirror doors, never a direct caller surface.
DECLARE r public.message_task_proposals%ROWTYPE; cfg jsonb := public.steering_proposal_mirror_cfg();
        sid uuid; stage text; outcome text; ttl text;
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true)
     OR NOT coalesce((cfg ->> 'message_task_proposals')::boolean, true) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.message_task_proposals WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  stage := CASE r.status WHEN 'pending' THEN 'pmo_review' WHEN 'withdrawn' THEN 'withdrawn' ELSE 'decided' END;
  outcome := CASE r.status WHEN 'linked' THEN 'approved' ELSE NULL END;
  ttl := CASE WHEN coalesce((cfg ->> 'include_message_title')::boolean, false)
              THEN 'Message task proposal: ' || r.title ELSE 'Message task proposal' END;
  sid := public.steering_proposal_mirror_row('message_task_proposals', r.id, 'other', ttl,
    'A task was proposed from a message (status ' || r.status ||
      '). The message, its thread and the proposal title stay in Connect; only members of the thread read them.',
    r.proposed_by, stage, outcome, r.linked_by, r.linked_at);
  IF sid IS NOT NULL THEN
    UPDATE public.message_task_proposals
       SET steering_submission_id = sid,
           steering_decision_id = (SELECT decision_id FROM public.steering_proposal_links
                                    WHERE source_table = 'message_task_proposals' AND source_id = r.id)
     WHERE id = r.id;
  END IF;
  RETURN sid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_link_trigger_proposal(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal mirror helper; invoked only by the 9919 triggers and the admin-gated mirror doors, never a direct caller surface.
DECLARE r public.link_trigger_proposals%ROWTYPE; cfg jsonb := public.steering_proposal_mirror_cfg();
        sid uuid; stage text; outcome text; presenter uuid;
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true)
     OR NOT coalesce((cfg ->> 'link_trigger_proposals')::boolean, true) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.link_trigger_proposals WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  stage := CASE r.status WHEN 'open' THEN 'pmo_review' ELSE 'decided' END;
  outcome := CASE r.status WHEN 'applied' THEN 'approved' WHEN 'dismissed' THEN 'rejected' ELSE NULL END;
  SELECT coalesce(r.closed_by, t.created_by) INTO presenter
    FROM public.link_triggers t WHERE t.id = r.trigger_id;
  IF presenter IS NULL THEN
    SELECT gm.user_id INTO presenter
      FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id
       AND g.is_system_admins AND g.is_active
      JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL
     ORDER BY gm.user_id LIMIT 1;
  END IF;
  sid := public.steering_proposal_mirror_row('link_trigger_proposals', r.id, 'change',
    'Link trigger proposal: ' || r.target_register || '.' || r.target_field,
    'A linked record changed and a new version of ' || r.target_register || ' (' || r.target_field ||
      ') was proposed (status ' || r.status || '). Before/after values stay in Link proposals.',
    presenter, stage, outcome, r.closed_by, r.closed_at);
  IF sid IS NOT NULL THEN
    UPDATE public.link_trigger_proposals
       SET steering_submission_id = sid,
           steering_decision_id = (SELECT decision_id FROM public.steering_proposal_links
                                    WHERE source_table = 'link_trigger_proposals' AND source_id = r.id)
     WHERE id = r.id;
  END IF;
  RETURN sid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_proposal_mirror_trg() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: trigger function; mirrors the changed proposal row behind steering_*, no caller surface.
BEGIN
  IF TG_TABLE_NAME = 'structure_proposals' THEN
    PERFORM public.steering_mirror_structure_proposal(NEW.id);
  ELSIF TG_TABLE_NAME = 'message_task_proposals' THEN
    PERFORM public.steering_mirror_message_task_proposal(NEW.id);
  ELSE
    PERFORM public.steering_mirror_link_trigger_proposal(NEW.id);
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS z_steering_proposal_mirror ON public.structure_proposals;
CREATE TRIGGER z_steering_proposal_mirror AFTER INSERT OR UPDATE OF status ON public.structure_proposals
  FOR EACH ROW EXECUTE FUNCTION public.steering_proposal_mirror_trg();
DROP TRIGGER IF EXISTS z_steering_proposal_mirror ON public.message_task_proposals;
CREATE TRIGGER z_steering_proposal_mirror AFTER INSERT OR UPDATE OF status ON public.message_task_proposals
  FOR EACH ROW EXECUTE FUNCTION public.steering_proposal_mirror_trg();
DROP TRIGGER IF EXISTS z_steering_proposal_mirror ON public.link_trigger_proposals;
CREATE TRIGGER z_steering_proposal_mirror AFTER INSERT OR UPDATE OF status ON public.link_trigger_proposals
  FOR EACH ROW EXECUTE FUNCTION public.steering_proposal_mirror_trg();

CREATE OR REPLACE FUNCTION public.steering_proposal_mirror_status() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'settings', public.steering_proposal_mirror_cfg(),
    'sources', jsonb_build_object(
      'structure_proposals', jsonb_build_object(
        'total', (SELECT count(*) FROM public.structure_proposals),
        'linked', (SELECT count(*) FROM public.steering_proposal_links WHERE source_table = 'structure_proposals')),
      'message_task_proposals', jsonb_build_object(
        'total', (SELECT count(*) FROM public.message_task_proposals),
        'linked', (SELECT count(*) FROM public.steering_proposal_links WHERE source_table = 'message_task_proposals')),
      'link_trigger_proposals', jsonb_build_object(
        'total', (SELECT count(*) FROM public.link_trigger_proposals),
        'linked', (SELECT count(*) FROM public.steering_proposal_links WHERE source_table = 'link_trigger_proposals'))));
END $$;

CREATE OR REPLACE FUNCTION public.steering_proposal_mirror_backfill(p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r record;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  FOR r IN SELECT id FROM public.structure_proposals LOOP
    PERFORM public.steering_mirror_structure_proposal(r.id);
  END LOOP;
  FOR r IN SELECT id FROM public.message_task_proposals LOOP
    PERFORM public.steering_mirror_message_task_proposal(r.id);
  END LOOP;
  FOR r IN SELECT id FROM public.link_trigger_proposals LOOP
    PERFORM public.steering_mirror_link_trigger_proposal(r.id);
  END LOOP;
  PERFORM public.log_audit_write('steering_proposal_mirror_backfill', 'setting', 'steering.proposal_mirror',
    '{}'::jsonb, public.steering_proposal_mirror_status(), btrim(p_reason));
  RETURN public.steering_proposal_mirror_status();
END $$;

-- Backfill what already exists (idempotent; a switched-off source stays out).
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT id FROM public.structure_proposals LOOP
    PERFORM public.steering_mirror_structure_proposal(r.id);
  END LOOP;
  FOR r IN SELECT id FROM public.message_task_proposals LOOP
    PERFORM public.steering_mirror_message_task_proposal(r.id);
  END LOOP;
  FOR r IN SELECT id FROM public.link_trigger_proposals LOOP
    PERFORM public.steering_mirror_link_trigger_proposal(r.id);
  END LOOP;
END $$;

-- ===========================================================================
-- 3. Absence -> approval delegation
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.absence_delegations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  absence_id uuid NOT NULL,
  delegation_id uuid REFERENCES public.delegations (id) ON DELETE SET NULL,
  from_user_id uuid NOT NULL,
  delegate_user_id uuid,
  state text NOT NULL DEFAULT 'created'
    CHECK (state IN ('created', 'cancelled', 'expired', 'no_delegate', 'disabled')),
  valid_from timestamptz,
  valid_to timestamptz,
  scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  notified_created_at timestamptz,
  notified_cancelled_at timestamptz,
  notified_expired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (absence_id)
);
CREATE INDEX IF NOT EXISTS absence_delegations_delegation ON public.absence_delegations (delegation_id);
CREATE INDEX IF NOT EXISTS absence_delegations_expiry ON public.absence_delegations (state, valid_to);

INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
  ('absence_delegation', 'Absence approval delegation (expiry notices and backfill)',
        'تفويض اعتمادات الغياب (إشعارات الانتهاء والاستكمال)', 'hourly')
ON CONFLICT (code) DO NOTHING;

-- The identity door for the delegation row. delegations / delegation_grants /
-- delegation_regions are identity tables (008): the a_idm_backstop trigger
-- refuses every writer except the identity owner, and the beneficiary
-- backstop refuses a delegation made in another person's name. Recording an
-- absence is exactly that (a lead or an admin records it, the delegation is
-- from the absent person), so the write goes through these two functions,
-- owned by the identity owner like every idm_* door, executable only by the
-- definer roles that run absence_delegation_sync / _cancel -- never by the
-- application role. The create door refuses unless the sync has already
-- written the matching absence_delegations link (state 'created', no
-- delegation yet, same people and window): that link, written under the
-- absence settings, is the proof, and the beneficiary backstop below checks
-- the same link before it lets the identity owner insert.
CREATE OR REPLACE FUNCTION public.idm_absence_delegation_create(
  p_from uuid, p_delegate uuid, p_is_full boolean, p_grants jsonb,
  p_all_regions boolean, p_regions integer[], p_valid_from timestamptz,
  p_valid_to timestamptz, p_allow_redelegate boolean, p_reason text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal identity door; EXECUTE only for the definer roles, invoked only by absence_delegation_sync (9919), never a direct caller surface.
DECLARE did uuid; g jsonb;
BEGIN
  PERFORM public.idm_need_reason(p_reason);
  IF p_from IS NULL OR p_delegate IS NULL OR p_delegate = p_from THEN
    RAISE EXCEPTION 'absence delegation needs two different people' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_valid_from IS NULL OR p_valid_to IS NULL OR p_valid_to <= p_valid_from THEN
    RAISE EXCEPTION 'absence delegation window is empty' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT coalesce(p_is_full, false) AND coalesce(jsonb_array_length(p_grants), 0) = 0 THEN
    RAISE EXCEPTION 'a delegation needs grants or is_full' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.absence_delegations ad
                  WHERE ad.from_user_id = p_from AND ad.delegate_user_id = p_delegate
                    AND ad.state = 'created' AND ad.delegation_id IS NULL
                    AND ad.valid_from = p_valid_from AND ad.valid_to = p_valid_to) THEN
    RAISE EXCEPTION 'absence delegation link required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users x WHERE x.id = p_from AND x.status = 'active' AND x.deleted_at IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.users x WHERE x.id = p_delegate AND x.status = 'active' AND x.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'absence delegation people must be active' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.delegations (from_user_id, target_kind, target_user_id, is_full, all_regions,
    allow_redelegate, valid_from, valid_to, reason)
  VALUES (p_from, 'user', p_delegate, coalesce(p_is_full, false), coalesce(p_all_regions, false),
    coalesce(p_allow_redelegate, false), p_valid_from, p_valid_to, p_reason)
  RETURNING id INTO did;
  FOR g IN SELECT * FROM jsonb_array_elements(coalesce(p_grants, '[]'::jsonb)) LOOP
    INSERT INTO public.delegation_grants VALUES (did, g ->> 'module', (g ->> 'action')::"PermissionAction")
    ON CONFLICT DO NOTHING;
  END LOOP;
  INSERT INTO public.delegation_regions SELECT did, r FROM unnest(coalesce(p_regions, ARRAY[]::integer[])) r
  ON CONFLICT DO NOTHING;
  PERFORM public.idm_audit('delegation_created', 'delegation', did::text, NULL,
    jsonb_build_object('kind', 'user', 'user', p_delegate, 'from_user', p_from, 'grants', p_grants,
                       'full', p_is_full, 'until', p_valid_to, 'source', 'absence_delegation'), p_reason);
  RETURN did;
END $$;

CREATE OR REPLACE FUNCTION public.idm_absence_delegation_revoke(
  p_id uuid, p_revoked_by uuid, p_reason text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal identity door; EXECUTE only for the definer roles, invoked only by absence_delegation_cancel (9919), never a direct caller surface.
DECLARE n integer;
BEGIN
  PERFORM public.idm_need_reason(p_reason);
  UPDATE public.delegations
     SET revoked = true, revoked_at = now(), revoked_by = p_revoked_by
   WHERE id = p_id AND NOT revoked;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    PERFORM public.idm_audit('delegation_revoked', 'delegation', p_id::text, NULL,
      jsonb_build_object('source', 'absence_delegation'), p_reason);
  END IF;
END $$;

-- The beneficiary backstop (008) lets the identity owner insert a delegation
-- in another person's name only against the absence link above; every other
-- rule of that trigger is untouched. Patched in place on its stored text
-- (the data_reset_plan pattern below), once.
DO $$ DECLARE def text; anchor text := 'IF NEW.from_user_id IS DISTINCT FROM actor THEN'; hits integer; BEGIN
  def := pg_get_functiondef('public.idm_beneficiary_backstop()'::regprocedure);
  IF position('absence_delegations' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'idm_beneficiary_backstop: expected one delegations actor check, found %', hits; END IF;
    def := replace(def, anchor,
      'IF current_user IN (''sham_identity_owner'', ''pmis_identity_owner'') AND NEW.target_kind = ''user'' '
      || 'AND NEW.target_user_id IS DISTINCT FROM NEW.from_user_id '
      || 'AND EXISTS (SELECT 1 FROM public.absence_delegations ad WHERE ad.from_user_id = NEW.from_user_id '
      || 'AND ad.delegate_user_id = NEW.target_user_id AND ad.state = ''created'' AND ad.delegation_id IS NULL '
      || 'AND ad.valid_from = NEW.valid_from AND ad.valid_to = NEW.valid_to) THEN RETURN NEW; END IF; '
      || anchor);
    EXECUTE def;
  END IF;
END $$;

-- Who covers this absence, from the settings alone: the stand-in map first,
-- then the fixed person, then a lead of the absent person (deterministic).
CREATE OR REPLACE FUNCTION public.absence_delegation_delegate(p_user uuid, p_cfg jsonb) RETURNS uuid
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d uuid; src text := coalesce(p_cfg ->> 'delegate_source', 'lead');
BEGIN
  IF p_cfg -> 'standins' ? p_user::text THEN
    d := nullif(p_cfg -> 'standins' ->> p_user::text, '')::uuid;
  ELSIF src = 'fixed' THEN
    d := nullif(p_cfg ->> 'fixed_delegate_user_id', '')::uuid;
  ELSIF src = 'standin_map' THEN
    d := NULL;
  ELSE
    -- Cheap pre-filter first (the rsn_notify_absence pattern, 0140): only a
    -- holder of the reassign grant, or a person with a delegation, can lead
    -- anyone, so rsn_leads_person -- a per-region permission walk -- runs
    -- for those candidates alone, never for every active user. Without it
    -- an absence of a System Admin, whom no non-admin lead leads, walked
    -- that permission check over the whole users table before falling back
    -- to a System Admin, and the calendar-events absence test timed out.
    WITH cand AS MATERIALIZED (
      SELECT l.id FROM public.users l
       WHERE l.id <> p_user AND l.status = 'active' AND l.deleted_at IS NULL AND NOT l.is_break_glass
         AND (EXISTS (SELECT 1 FROM public.user_role_assignments ua
                      JOIN public.user_role_assignment_profiles ap ON ap.assignment_id = ua.id
                      JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                      JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = 'administer'
                      WHERE ua.user_id = l.id AND ua.valid_from <= now()
                        AND (ua.valid_to IS NULL OR ua.valid_to > now())
                        AND ('overrides.reassign' = g.module_key
                             OR 'overrides.reassign' LIKE g.module_key || '.%'))
              OR EXISTS (SELECT 1 FROM public.app_user_delegations(l.id)))
    )
    SELECT cand.id INTO d FROM cand
     WHERE public.rsn_leads_person(cand.id, p_user)
       AND NOT public.app_user_is_system_admin(cand.id)
     ORDER BY cand.id LIMIT 1;
    IF d IS NULL THEN
      SELECT gm.user_id INTO d
        FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id
         AND g.is_system_admins AND g.is_active
        JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL
       WHERE gm.user_id <> p_user
       ORDER BY gm.user_id LIMIT 1;
    END IF;
  END IF;
  IF d IS NULL OR d = p_user
     OR NOT EXISTS (SELECT 1 FROM public.users x WHERE x.id = d AND x.status = 'active' AND x.deleted_at IS NULL) THEN
    RETURN NULL;
  END IF;
  RETURN d;
END $$;

CREATE OR REPLACE FUNCTION public.absence_delegation_notify(
  p_absence uuid, p_event text, p_from uuid, p_delegate uuid, p_recorded_by uuid,
  p_from_date date, p_to_date date) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal notice helper; invoked only by the 9919 absence trigger and tick, never a direct caller surface.
DECLARE cfg jsonb := public.absence_delegation_cfg(); recipients uuid[];
        from_name text; delegate_name text; ttl text; body text;
BEGIN
  IF NOT coalesce((cfg ->> ('notify_' || p_event))::boolean, true) THEN RETURN 0; END IF;
  SELECT display_name INTO from_name FROM public.users WHERE id = p_from;
  SELECT display_name INTO delegate_name FROM public.users WHERE id = p_delegate;
  ttl := CASE p_event
    WHEN 'created' THEN 'Approval delegation created for an absence'
    WHEN 'cancelled' THEN 'Approval delegation cancelled'
    ELSE 'Approval delegation expired' END;
  body := coalesce(delegate_name, 'The delegate') || ' covers approvals for ' ||
          coalesce(from_name, 'the absent person') || ' from ' || p_from_date || ' to ' || p_to_date ||
          CASE p_event WHEN 'created' THEN ' (absence delegation).'
                       WHEN 'cancelled' THEN '; the delegation was cancelled with the absence change.'
                       ELSE '; the absence window has ended.' END;
  SELECT coalesce(array_agg(DISTINCT x), ARRAY[]::uuid[]) INTO recipients
    FROM unnest(ARRAY[p_delegate, p_from, p_recorded_by]) AS x WHERE x IS NOT NULL;
  -- The central notifications unit (4919), under the existing absence kind.
  RETURN public.notify_emit(recipients, 'absence_alert', ttl, body, '/absence');
END $$;

-- One audit row for an absence-delegation event, whoever drove it: a
-- signed-in recorder through log_audit_write, the hourly tick or a
-- seed/migration absence write (no signed-in actor) directly as the definer
-- owner with the recorder as actor and the job stamped when there is one.
CREATE OR REPLACE FUNCTION public.absence_delegation_audit(
  p_action text, p_absence uuid, p_before jsonb, p_after jsonb, p_reason text,
  p_fallback_actor uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal audit helper; invoked only by the 9919 absence sync/cancel, never a direct caller surface.
BEGIN
  IF public.app_actor() IS NOT NULL THEN
    PERFORM public.log_audit_write(p_action, 'absence', p_absence::text, p_before, p_after, p_reason);
  ELSE
    INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id, via, job_name)
    VALUES (p_action, 'absence', p_absence::text, p_before, p_after, p_reason, p_fallback_actor,
            CASE WHEN public.app_ctx_get('via') = 'job' THEN 'job' END,
            public.app_ctx_get('job_name'));
  END IF;
END $$;

-- Cancel the live delegation of one absence link, with notice and audit.
CREATE OR REPLACE FUNCTION public.absence_delegation_cancel(
  p_link uuid, p_reason text, p_event text DEFAULT 'cancelled') RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal helper; invoked only by the 9919 absence trigger and tick, never a direct caller surface.
DECLARE lk public.absence_delegations%ROWTYPE; ab public.absences%ROWTYPE;
BEGIN
  SELECT * INTO lk FROM public.absence_delegations WHERE id = p_link FOR UPDATE;
  IF NOT FOUND OR lk.state <> 'created' THEN RETURN; END IF;
  IF lk.delegation_id IS NOT NULL THEN
    PERFORM public.idm_absence_delegation_revoke(lk.delegation_id,
      coalesce(public.app_actor(), lk.from_user_id), p_reason);
  END IF;
  UPDATE public.absence_delegations
     SET state = p_event, updated_at = now(),
         notified_cancelled_at = CASE WHEN p_event = 'cancelled' THEN now() ELSE notified_cancelled_at END,
         notified_expired_at = CASE WHEN p_event = 'expired' THEN now() ELSE notified_expired_at END
   WHERE id = lk.id;
  SELECT * INTO ab FROM public.absences WHERE id = lk.absence_id;
  PERFORM public.absence_delegation_notify(lk.absence_id, p_event, lk.from_user_id, lk.delegate_user_id,
    ab.recorded_by, coalesce(ab.from_date, lk.valid_from::date), coalesce(ab.to_date, (lk.valid_to - interval '1 day')::date));
  PERFORM public.absence_delegation_audit('absence_delegation_' || p_event, lk.absence_id,
    jsonb_build_object('delegation_id', lk.delegation_id, 'delegate_user_id', lk.delegate_user_id,
                       'valid_from', lk.valid_from, 'valid_to', lk.valid_to),
    NULL, p_reason, lk.from_user_id);
END $$;

-- Make the delegation of one absence match the settings now. Idempotent: an
-- unchanged absence with the same delegate and window writes nothing.
CREATE OR REPLACE FUNCTION public.absence_delegation_sync(p_absence uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal sync; invoked only by the 9919 absence trigger and the hourly tick, never a direct caller surface.
DECLARE ab public.absences%ROWTYPE; cfg jsonb := public.absence_delegation_cfg();
        lk public.absence_delegations%ROWTYPE; delegate uuid; did uuid;
        vf timestamptz; vt timestamptz; grants jsonb; is_full boolean; all_regions boolean;
        regs integer[]; m text; g jsonb;
BEGIN
  SELECT * INTO ab FROM public.absences WHERE id = p_absence;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO lk FROM public.absence_delegations WHERE absence_id = ab.id FOR UPDATE;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    IF lk.id IS NOT NULL AND lk.state = 'created' THEN
      PERFORM public.absence_delegation_cancel(lk.id, 'Absence delegation switched off in Settings.');
    END IF;
    INSERT INTO public.absence_delegations (absence_id, from_user_id, state, scope)
    VALUES (ab.id, ab.user_id, 'disabled', cfg)
    ON CONFLICT (absence_id) DO UPDATE SET state = 'disabled', scope = EXCLUDED.scope, updated_at = now()
      WHERE public.absence_delegations.state <> 'created';
    RETURN NULL;
  END IF;
  delegate := public.absence_delegation_delegate(ab.user_id, cfg);
  vf := ab.from_date::timestamptz;
  vt := (ab.to_date + 1)::timestamptz;
  IF delegate IS NULL THEN
    IF lk.id IS NOT NULL AND lk.state = 'created' THEN
      PERFORM public.absence_delegation_cancel(lk.id, 'No delegate is configured for this absence.');
    END IF;
    INSERT INTO public.absence_delegations (absence_id, from_user_id, state, valid_from, valid_to, scope)
    VALUES (ab.id, ab.user_id, 'no_delegate', vf, vt, cfg)
    ON CONFLICT (absence_id) DO UPDATE SET state = 'no_delegate', delegate_user_id = NULL,
      valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to, scope = EXCLUDED.scope, updated_at = now()
      WHERE public.absence_delegations.state <> 'created';
    PERFORM public.absence_delegation_audit('absence_delegation_no_delegate', ab.id, NULL,
      jsonb_build_object('user_id', ab.user_id, 'from_date', ab.from_date, 'to_date', ab.to_date),
      'Absence delegation is on but no delegate resolves from the settings.', ab.recorded_by);
    RETURN NULL;
  END IF;
  IF lk.id IS NOT NULL AND lk.state = 'created' AND lk.delegate_user_id = delegate
     AND lk.valid_from = vf AND lk.valid_to = vt AND lk.delegation_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.delegations d WHERE d.id = lk.delegation_id AND NOT d.revoked) THEN
    RETURN lk.delegation_id;
  END IF;
  IF lk.id IS NOT NULL AND lk.state = 'created' THEN
    PERFORM public.absence_delegation_cancel(lk.id, 'The absence changed; its approval delegation is replaced.');
    SELECT * INTO lk FROM public.absence_delegations WHERE absence_id = ab.id FOR UPDATE;
  END IF;
  is_full := coalesce(cfg ->> 'scope', 'approvals') = 'full';
  grants := '[]'::jsonb;
  IF coalesce(cfg ->> 'scope', 'approvals') = 'approvals' THEN
    grants := jsonb_build_array(
      jsonb_build_object('module', 'approvals', 'action', 'view'),
      jsonb_build_object('module', 'approvals', 'action', 'approve'));
    FOR m IN SELECT jsonb_array_elements_text(coalesce(cfg -> 'module_codes', '[]'::jsonb)) LOOP
      grants := grants || jsonb_build_array(
        jsonb_build_object('module', m, 'action', 'view'),
        jsonb_build_object('module', m, 'action', 'approve'));
    END LOOP;
  ELSIF coalesce(cfg ->> 'scope', 'approvals') = 'grants' THEN
    grants := coalesce(cfg -> 'grants', '[]'::jsonb);
    IF jsonb_array_length(grants) = 0 THEN
      grants := jsonb_build_array(
        jsonb_build_object('module', 'approvals', 'action', 'view'),
        jsonb_build_object('module', 'approvals', 'action', 'approve'));
    END IF;
  END IF;
  IF coalesce(cfg ->> 'region_mode', 'user_regions') = 'all' THEN
    all_regions := true; regs := ARRAY[]::integer[];
  ELSIF coalesce(cfg ->> 'region_mode', 'user_regions') = 'region_codes' THEN
    SELECT coalesce(array_agg(x::int ORDER BY x::int), ARRAY[]::integer[]) INTO regs
      FROM jsonb_array_elements_text(coalesce(cfg -> 'region_codes', '[]'::jsonb)) x;
    all_regions := cardinality(regs) = 0;
  ELSE
    regs := public.rsn_user_regions(ab.user_id);
    all_regions := regs IS NULL;
    regs := coalesce(regs, ARRAY[]::integer[]);
  END IF;
  -- The link first (state 'created', no delegation yet): it is the proof the
  -- identity door and the beneficiary backstop check. The delegation row is
  -- then written by the identity owner, never by this definer function.
  INSERT INTO public.absence_delegations
    (absence_id, delegation_id, from_user_id, delegate_user_id, state, valid_from, valid_to, scope, notified_created_at)
  VALUES (ab.id, NULL, ab.user_id, delegate, 'created', vf, vt, cfg, now())
  ON CONFLICT (absence_id) DO UPDATE SET delegation_id = NULL,
    from_user_id = EXCLUDED.from_user_id, delegate_user_id = EXCLUDED.delegate_user_id,
    state = 'created', valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to,
    scope = EXCLUDED.scope, notified_created_at = now(),
    notified_cancelled_at = NULL, notified_expired_at = NULL, updated_at = now();
  did := public.idm_absence_delegation_create(ab.user_id, delegate, is_full, grants, all_regions, regs, vf, vt,
    coalesce((cfg ->> 'allow_redelegate')::boolean, false),
    'Approval delegation for the absence ' || ab.from_date || ' to ' || ab.to_date || ' (absence.delegation settings).');
  UPDATE public.absence_delegations SET delegation_id = did, updated_at = now() WHERE absence_id = ab.id;
  PERFORM public.absence_delegation_notify(ab.id, 'created', ab.user_id, delegate, ab.recorded_by, ab.from_date, ab.to_date);
  PERFORM public.absence_delegation_audit('absence_delegation_created', ab.id, NULL,
    jsonb_build_object('delegation_id', did, 'delegate_user_id', delegate, 'valid_from', vf, 'valid_to', vt,
                       'scope', cfg ->> 'scope', 'grants', grants, 'all_regions', all_regions, 'regions', regs),
    'Approval delegation created from the absence by the absence.delegation settings.', ab.recorded_by);
  RETURN did;
END $$;

CREATE OR REPLACE FUNCTION public.absence_delegation_trg() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: trigger function; keeps the absence approval delegation in step with its absence, no caller surface.
DECLARE lk public.absence_delegations%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT * INTO lk FROM public.absence_delegations WHERE absence_id = OLD.id;
    IF lk.id IS NOT NULL AND lk.state = 'created' THEN
      PERFORM public.absence_delegation_cancel(lk.id, 'The absence was deleted; its approval delegation is cancelled.');
    END IF;
    RETURN NULL;
  END IF;
  PERFORM public.absence_delegation_sync(NEW.id);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS z_absence_delegation ON public.absences;
CREATE TRIGGER z_absence_delegation AFTER INSERT OR UPDATE OF user_id, from_date, to_date OR DELETE
  ON public.absences FOR EACH ROW EXECUTE FUNCTION public.absence_delegation_trg();

-- Hourly: expiry notices once, and absences recorded before the switch (or a
-- delegate) existed get their delegation. The job context is the signed one
-- of job absence_delegation; a settings editor may also run it by hand.
CREATE OR REPLACE FUNCTION public.absence_delegation_tick() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lk record; ab record; expired integer := 0; created integer := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'absence_delegation'
     AND NOT (public.app_actor() IS NOT NULL AND public.app_can('settings', 'edit')) THEN
    RAISE EXCEPTION 'absence delegation job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR lk IN SELECT id FROM public.absence_delegations
             WHERE state = 'created' AND valid_to IS NOT NULL AND valid_to <= now()
               AND notified_expired_at IS NULL LOOP
    PERFORM public.absence_delegation_cancel(lk.id, 'The absence window ended; its approval delegation expired.', 'expired');
    expired := expired + 1;
  END LOOP;
  IF coalesce((public.absence_delegation_cfg() ->> 'enabled')::boolean, true) THEN
    FOR ab IN SELECT a.id FROM public.absences a
               LEFT JOIN public.absence_delegations l ON l.absence_id = a.id
              WHERE a.to_date >= current_date AND (l.id IS NULL OR l.state IN ('no_delegate', 'disabled')) LOOP
      IF public.absence_delegation_sync(ab.id) IS NOT NULL THEN created := created + 1; END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('expired', expired, 'created', created);
END $$;

CREATE OR REPLACE FUNCTION public.absence_delegation_status() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'settings', public.absence_delegation_cfg(),
    'links', (SELECT count(*) FROM public.absence_delegations),
    'by_state', coalesce((SELECT jsonb_object_agg(state, n) FROM
      (SELECT state, count(*) AS n FROM public.absence_delegations GROUP BY state) s), '{}'::jsonb));
END $$;

-- ===========================================================================
-- Ownership, RLS and grants (named roles only; the app role writes nothing)
-- ===========================================================================
DO $$ DECLARE t text; f text; BEGIN
  FOREACH t IN ARRAY ARRAY['steering_proposal_links', 'absence_delegations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %s USING (true) WITH CHECK (true)',
      t || '_definer', t,
      (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_definer', 'pmis_definer']) AS r JOIN pg_roles ON rolname = r));
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL TO %s USING (app_is_seeding()) WITH CHECK (app_is_seeding())',
      t, (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_definer', 'pmis_definer', 'sham_reset_owner', 'pmis_reset_owner']) AS r JOIN pg_roles ON rolname = r));
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_reset', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %s USING (true) WITH CHECK (true)',
      t || '_reset', t,
      (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_reset_owner', 'pmis_reset_owner']) AS r JOIN pg_roles ON rolname = r));
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM sham_app, pmis_app', t);
      EXECUTE format('GRANT SELECT ON public.%I TO sham_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT SELECT ON public.%I TO pmis_app', t);
    END IF;
    FOREACH f IN ARRAY ARRAY['sham_reset_owner', 'pmis_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
        EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.%I TO %I', t, f);
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER TABLE public.steering_proposal_links OWNER TO pmis_definer;
    ALTER TABLE public.absence_delegations OWNER TO pmis_definer;
  END IF;
END $$;

-- The absence list reads its delegation link as the app role: the absent
-- person, the delegate, their lead, or a settings viewer may see the row.
DO $$ BEGIN
  EXECUTE 'DROP POLICY IF EXISTS absence_delegations_read ON public.absence_delegations';
  EXECUTE format('CREATE POLICY absence_delegations_read ON public.absence_delegations FOR SELECT TO %s '
    || 'USING (from_user_id = public.app_actor() OR delegate_user_id = public.app_actor() '
    || 'OR public.app_can(''settings'', ''view'') '
    || 'OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = absence_delegations.from_user_id AND u.manager_id = public.app_actor()))',
    (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_app', 'pmis_app']) AS r JOIN pg_roles ON rolname = r));
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'relations_manual_links_cfg()', 'steering_proposal_mirror_cfg()', 'absence_delegation_cfg()',
    'manual_steering_absence_settings_save(text,jsonb,text,text[],text[])',
    'relations_manual_links_settings_save(jsonb,text)',
    'steering_proposal_mirror_settings_save(jsonb,text)',
    'absence_delegation_settings_save(jsonb,text)',
    'record_link_end_ok(text,uuid,text)', 'record_link_manual_json(uuid)',
    'record_link_manual_create(text,uuid,text,uuid,text)', 'record_link_manual_delete(uuid,text)',
    'register_link_coverage()',
    'steering_proposal_default_committee()',
    'steering_proposal_mirror_row(text,uuid,text,text,text,uuid,text,text,uuid,timestamptz)',
    'steering_mirror_structure_proposal(uuid)', 'steering_mirror_message_task_proposal(uuid)',
    'steering_mirror_link_trigger_proposal(uuid)', 'steering_proposal_mirror_trg()',
    'steering_proposal_mirror_status()', 'steering_proposal_mirror_backfill(text)',
    'absence_delegation_delegate(uuid,jsonb)',
    'absence_delegation_audit(text,uuid,jsonb,jsonb,text,uuid)',
    'absence_delegation_notify(uuid,text,uuid,uuid,uuid,date,date)',
    'absence_delegation_cancel(uuid,text,text)', 'absence_delegation_sync(uuid)',
    'absence_delegation_trg()', 'absence_delegation_tick()', 'absence_delegation_status()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.relations_manual_links_settings_save(jsonb, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.steering_proposal_mirror_settings_save(jsonb, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.absence_delegation_settings_save(jsonb, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.record_link_manual_create(text, uuid, text, uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.record_link_manual_delete(uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.register_link_coverage() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.steering_proposal_mirror_status() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.steering_proposal_mirror_backfill(text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.absence_delegation_tick() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.absence_delegation_status() TO pmis_app;
  END IF;
END $$;

-- The identity doors belong to the identity owner (008 pattern; the
-- ren_sham sweep moves pmis_identity_owner ownership to sham_identity_owner
-- on deployment) and only the definer roles may execute them.
DO $$ DECLARE f text; r text; own text; BEGIN
  own := CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN 'pmis_identity_owner'
              WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_identity_owner') THEN 'sham_identity_owner' END;
  FOREACH f IN ARRAY ARRAY[
    'idm_absence_delegation_create(uuid,uuid,boolean,jsonb,boolean,integer[],timestamptz,timestamptz,boolean,text)',
    'idm_absence_delegation_revoke(uuid,uuid,text)'] LOOP
    IF own IS NOT NULL THEN EXECUTE format('ALTER FUNCTION public.%s OWNER TO %I', f, own); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', f, r);
      END IF;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
  -- The identity door and the beneficiary backstop read the link ledger.
  FOREACH r IN ARRAY ARRAY['sham_identity_owner', 'pmis_identity_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT ON public.absence_delegations TO %I', r);
    END IF;
  END LOOP;
END $$;

-- Rights the 9919 surfaces actually run with:
--   * the entity page reads the manual-link switches as the application role
--     (relations_manual_links_cfg: the enabled / allow_delete switches the
--     page itself shows; the other two cfg readers stay definer-internal);
--   * record_link_end_ok runs as the definer owner and resolves each end
--     through entity_ref (921: EXECUTE was the application role's only), so
--     the definer roles get EXECUTE on it -- the edit/region check in
--     record_link_end_ok is still the gate, a missing or uneditable end
--     still answers the same not_found;
--   * the steering mirror trigger and status door read and stamp
--     message_task_proposals as the definer owner (2895 granted it to
--     nobody), and the mirror / absence-delegate resolution reads
--     groups / group_members / users, the absence sync reads delegations;
--   * the shared helpers the 9919 definer functions call.
DO $$ DECLARE r text; f text; BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.relations_manual_links_cfg() TO %I', r);
    END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.entity_ref(text, uuid) TO %I', r);
      EXECUTE format('GRANT SELECT, UPDATE ON public.message_task_proposals TO %I', r);
      EXECUTE format('GRANT SELECT ON public.groups, public.group_members, public.users, public.delegations, '
                     || 'public.user_role_assignments, public.user_role_assignment_profiles, '
                     || 'public.permission_profiles, public.permission_grants TO %I', r);
      EXECUTE format('GRANT INSERT ON public.audit_log TO %I', r);
      FOREACH f IN ARRAY ARRAY[
        'app_actor()', 'app_can(text,text)', 'app_can(text,"PermissionAction")', 'app_ctx_get(text)',
        'app_user_is_system_admin(uuid)', 'calc_require_reason(text)',
        'wf_actor_regions(text,"PermissionAction")', 'wf_err(text,jsonb)',
        'rsn_leads_person(uuid,uuid)', 'rsn_user_regions(uuid)', 'app_user_delegations(uuid)',
        'log_audit_write(text,text,text,jsonb,jsonb,text,uuid,integer,uuid,boolean)',
        'notify_emit(uuid[],text,text,text,text,uuid,integer,text,text,interval)'] LOOP
        IF to_regprocedure('public.' || f) IS NOT NULL THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
        END IF;
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- Data reset coverage: the two ledgers follow their sources (KEEP with the
-- steering/absences records they link). data_reset_plan() is patched in
-- place, never redefined, and only when its anchor is found once.
DO $$ DECLARE def text; anchor text := '''ui_assets'''; hits integer; BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''steering_proposal_links''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''steering_proposal_links'', ''absence_delegations''');
    EXECUTE def;
  END IF;
END $$;
