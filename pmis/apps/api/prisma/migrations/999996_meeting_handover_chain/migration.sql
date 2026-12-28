-- 999996_meeting_handover_chain: gaps 4+5 (Ahmed, Coding priority 1).
-- Mirror: db/sql/999996_meeting_handover_chain.sql (kept byte-identical).
-- Reservation: docs/reference/migration-reservations.md row 999996
-- (verified free on main c33874e39105 and in the registry; sorts after
-- 999992_ai_governed_actions (#4442) and before 99999 in lexicographic order).
--
-- WHAT. Two chains over the EXISTING engines only -- no parallel table,
-- engine, register or outbox:
--   (4) Meeting Action Items -> Tasks. A Connect action item that a HUMAN
--       confirmed (meeting_action_confirm) or added by hand, and an open
--       action row of an approved Meetings register record, enqueue ONE
--       deduped event in the one automation_event_outbox (4297/4298/99958).
--       The chain drain creates exactly one task_instances row (the Steering
--       pattern of 12340), links it back (connect_meeting_action_items.task_id
--       / record_links meeting_action_task) and stamps source, owner and due
--       date on the task. AI-extracted items stay 'proposed' and create
--       NOTHING until a human confirms them (HITL; can_execute=false stays
--       hard in 999992/#4442 and ai-governance -- this migration never lets
--       an AI proposal execute). Re-emitting the same event inserts no second
--       outbox row and creates no second task. An action without owner, due
--       date, site or a configured task definition never becomes an
--       incomplete task: it escalates (notification + audit + visible
--       pending/dead outbox row) under the admin policy below.
--   (5) Readiness/Handover -> As-Built -> Warranty/DLP -> Lessons Learned.
--       Approving a readiness_handover record generates/links the site
--       As-Built entry; approving As-Built generates/links the Warranty/DLP
--       entry; approving Warranty generates the Lessons Learned draft.
--       Every step is one deduped Outbox event, the generated record is an
--       ordinary entry record of its existing register (source='automation',
--       provenance in custom.chain), and the links are the existing
--       register_links declarations + record_links rows. Mandatory gates,
--       all settings-driven: Warranty/DLP does not open while Handover is
--       incomplete (or As-Built unapproved), and DLP does not close
--       (fac_date) without the required Lessons record.
-- SETTINGS. One key automation.meeting_handover_chain in the Settings Key
-- Matrix (99960): one registry row, owner door admin_save_chain_settings
-- (System Admin, reason, audited), shipped default OFF (safe: nothing
-- changes until an admin enables it and sets task_def_code -- activation
-- only, no code after). Inside the enabled chain the defaults are strict:
-- owner required, handover completeness required, lessons required before
-- DLP close. The daily automation_flows job drains the chain events with
-- the existing outbox retry/backoff/dead-letter settings; a trigger also
-- drains immediately in its own transaction, so the normal path is instant
-- and a failure stays visible in the Outbox instead of failing the user.
-- FOLDED from the duplicate handover carrier #4446 (999712; this carrier
-- is the survivor for gap 5, #4446 closes only after this merges with a
-- 100% no-loss proof): the Handover gate at As-Built generation (required
-- O&M/HOTO dates per settings, om_checklist N/A needs its reason, and an
-- open critical NCR for the site blocks generation while
-- block_on_open_critical_ncr is on -- a failed gate generates nothing and
-- is audited + escalated as handover_chain_blocked with the reasons, the
-- approval itself is never blocked); lessons_mandatory (default on:
-- while on, the Lessons draft is generated at warranty approval even if
-- generate_lessons_on_warranty_approved was switched off); warranty
-- prefill completed (PAC start from the linked handover O&M or HOTO
-- date, end_date from months, claim_status, remark); lessons prefill
-- (Quality category, description, readiness/handover link); reuse of
-- the one-per-site As-Built record, linked back; tpl_sync_all after the
-- link declarations. #4446's register-rules settings object and
-- always-on generation are superseded by this carrier's complete
-- automation.meeting_handover_chain settings (OFF by default,
-- activation only) and its readiness_record_id link naming.
-- RECOVERY + TOWER (audit fix, same carrier). A blocked/skipped step is
-- never 'done': its Outbox row stays pending, parked (available_at
-- infinity, result status blocked/skipped/escalated with the reasons),
-- and is re-opened and re-evaluated when the blocking fact is fixed --
-- a handover date/reason corrected, a critical NCR closed, the chain
-- settings saved/enabled, the source record updated, or an admin
-- replay. Re-emitting a dedupe whose row is blocked/skipped/dead
-- re-opens it; only a genuinely completed step stays a duplicate.
-- The chain drain also passes the one tower gate of 999998
-- (automation_tower_flows_gate): tower master or automation_flows off,
-- or the gate unreadable, suppresses the chain fail-closed -- rows
-- stay pending parked, nothing is generated, and re-enabling the
-- tower lets the next drain (daily job, admin door, or the emitting
-- trigger) run them. Provenance is stamped on every path, including a
-- pre-existing As-Built/Warranty/Lessons record, and the handover
-- chosen for warranty start_date / lessons readiness is deterministic
-- (the As-Built-linked handover first, then latest approved).
-- SECURITY. Every door is SECURITY DEFINER owned by pmis_definer with
-- EXECUTE only where named; internal handlers are never granted to the app
-- role. A non-participant / user without the register rights sees nothing:
-- the status door re-checks participation / record visibility and answers
-- not_found otherwise. No baseline, approval or permission is widened.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- 1. Settings: shipped OFF, strict inside once enabled.
-- ---------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('automation.meeting_handover_chain',
   '{"enabled": false, "version": 0, "meeting_actions": {"enabled": true, "create_task_on_confirm": true, "create_task_on_manual_add": true, "register_meetings_enabled": true, "task_def_code": null, "require_owner": true, "require_due": false, "default_due_days": 7, "missing_owner_policy": "escalate", "missing_due_policy": "default", "missing_site_policy": "escalate", "notify_owner": true, "notify_organizer_on_escalation": true}, "handover_chain": {"enabled": true, "generate_as_built_on_handover_approved": true, "generate_warranty_on_as_built_approved": true, "generate_lessons_on_warranty_approved": true, "generate_lessons_on_dlp_close": false, "require_handover_complete_before_warranty": true, "handover_requires_om_acceptance": true, "handover_requires_hoto": true, "require_as_built_approved_before_warranty": true, "require_lessons_before_dlp_close": true, "lessons_must_be_approved": true, "lessons_mandatory": true, "block_on_open_critical_ncr": true, "warranty_months": 12, "warranty_start_basis": "PAC"}}'::jsonb,
   'Meeting actions to tasks and the Readiness/Handover to As-Built to Warranty/DLP to Lessons chain (999996): OFF by default; strict gates inside once enabled.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('automation.meeting_handover_chain', 'automation', 'object',
   '{"enabled": false, "version": 0, "meeting_actions": {"enabled": true, "create_task_on_confirm": true, "create_task_on_manual_add": true, "register_meetings_enabled": true, "task_def_code": null, "require_owner": true, "require_due": false, "default_due_days": 7, "missing_owner_policy": "escalate", "missing_due_policy": "default", "missing_site_policy": "escalate", "notify_owner": true, "notify_organizer_on_escalation": true}, "handover_chain": {"enabled": true, "generate_as_built_on_handover_approved": true, "generate_warranty_on_as_built_approved": true, "generate_lessons_on_warranty_approved": true, "generate_lessons_on_dlp_close": false, "require_handover_complete_before_warranty": true, "handover_requires_om_acceptance": true, "handover_requires_hoto": true, "require_as_built_approved_before_warranty": true, "require_lessons_before_dlp_close": true, "lessons_must_be_approved": true, "lessons_mandatory": true, "block_on_open_critical_ncr": true, "warranty_months": 12, "warranty_start_basis": "PAC"}}'::jsonb,
   'admin_save_chain_settings', '/admin/settings/alerts/automation',
   'Meeting Action Items become Tasks through the one Outbox (human-confirmed only; AI proposals never execute), and Readiness/Handover generates As-Built, then Warranty/DLP, then Lessons Learned with mandatory settings-driven gates (999996). OFF by default.',
   'meeting handover chain (999996)', now(), ARRAY['global'],
   '{"required_keys":["enabled","meeting_actions","handover_chain"]}'::jsonb,
   '{"control":"json","section":"alerts/automations","label_en":"Meeting and handover chain","label_ar":"سلسلة الاجتماعات والتسليم","order":67}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/alerts/automation","en":"Automation centre","ar":"مركز الأتمتة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.chain_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'version', coalesce((v ->> 'version')::int, 0),
    'meeting_actions', '{"enabled": true, "create_task_on_confirm": true, "create_task_on_manual_add": true, "register_meetings_enabled": true, "task_def_code": null, "require_owner": true, "require_due": false, "default_due_days": 7, "missing_owner_policy": "escalate", "missing_due_policy": "default", "missing_site_policy": "escalate", "notify_owner": true, "notify_organizer_on_escalation": true}'::jsonb
      || coalesce(v -> 'meeting_actions', '{}'::jsonb),
    'handover_chain', '{"enabled": true, "generate_as_built_on_handover_approved": true, "generate_warranty_on_as_built_approved": true, "generate_lessons_on_warranty_approved": true, "generate_lessons_on_dlp_close": false, "require_handover_complete_before_warranty": true, "handover_requires_om_acceptance": true, "handover_requires_hoto": true, "require_as_built_approved_before_warranty": true, "require_lessons_before_dlp_close": true, "lessons_must_be_approved": true, "lessons_mandatory": true, "block_on_open_critical_ncr": true, "warranty_months": 12, "warranty_start_basis": "PAC"}'::jsonb
      || coalesce(v -> 'handover_chain', '{}'::jsonb))
  FROM (SELECT coalesce((SELECT value FROM public.settings WHERE key = 'automation.meeting_handover_chain'), '{}'::jsonb) AS v) s
$$;

CREATE OR REPLACE FUNCTION public.admin_chain_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages the meeting and handover chain settings.'));
  END IF;
  RETURN public.chain_settings() || jsonb_build_object('health', jsonb_build_object(
    'pending', (SELECT count(*) FROM public.automation_event_outbox WHERE source IN ('meeting_chain', 'handover_chain') AND status = 'pending'),
    'dead', (SELECT count(*) FROM public.automation_event_outbox WHERE source IN ('meeting_chain', 'handover_chain') AND status = 'dead'),
    'done', (SELECT count(*) FROM public.automation_event_outbox WHERE source IN ('meeting_chain', 'handover_chain') AND status = 'done')));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_chain_settings(p_cfg jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; after jsonb; ma jsonb; hc jsonb; k text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages the meeting and handover chain settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object'
     OR jsonb_typeof(p_cfg -> 'enabled') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_cfg -> 'meeting_actions') IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_cfg -> 'handover_chain') IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'enabled, meeting_actions and handover_chain are required.'))));
  END IF;
  ma := public.chain_settings() -> 'meeting_actions' || (p_cfg -> 'meeting_actions');
  hc := public.chain_settings() -> 'handover_chain' || (p_cfg -> 'handover_chain');
  FOREACH k IN ARRAY ARRAY['enabled','create_task_on_confirm','create_task_on_manual_add','register_meetings_enabled','require_owner','require_due','notify_owner','notify_organizer_on_escalation'] LOOP
    IF jsonb_typeof(ma -> k) IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
        jsonb_build_object('path', '/meeting_actions/' || k, 'code', 'invalid', 'message', k || ' is true or false.'))));
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['enabled','generate_as_built_on_handover_approved','generate_warranty_on_as_built_approved','generate_lessons_on_warranty_approved','generate_lessons_on_dlp_close','require_handover_complete_before_warranty','handover_requires_om_acceptance','handover_requires_hoto','require_as_built_approved_before_warranty','require_lessons_before_dlp_close','lessons_must_be_approved','lessons_mandatory','block_on_open_critical_ncr'] LOOP
    IF jsonb_typeof(hc -> k) IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
        jsonb_build_object('path', '/handover_chain/' || k, 'code', 'invalid', 'message', k || ' is true or false.'))));
    END IF;
  END LOOP;
  IF coalesce(ma ->> 'missing_owner_policy', '') NOT IN ('escalate', 'block')
     OR coalesce(ma ->> 'missing_due_policy', '') NOT IN ('default', 'escalate', 'block')
     OR coalesce(ma ->> 'missing_site_policy', '') NOT IN ('escalate', 'block')
     OR coalesce((ma ->> 'default_due_days')::int, 0) NOT BETWEEN 1 AND 365
     OR coalesce((hc ->> 'warranty_months')::int, 0) NOT BETWEEN 1 AND 240
     OR coalesce(hc ->> 'warranty_start_basis', '') NOT IN ('PAC', 'Install', 'OnAir')
     OR (ma -> 'task_def_code' IS NOT NULL AND ma -> 'task_def_code' <> 'null'::jsonb
         AND coalesce(ma ->> 'task_def_code', '') !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'A chain policy, day/month count, start basis or task definition code is not valid.'))));
  END IF;
  -- A gate that can never be satisfied is refused at save time, not discovered
  -- at DLP close: approved lessons cannot be required before close while the
  -- only generation point is the close itself.
  IF (hc ->> 'require_lessons_before_dlp_close')::boolean
     AND (hc ->> 'lessons_must_be_approved')::boolean
     AND NOT (hc ->> 'generate_lessons_on_warranty_approved')::boolean
     AND NOT coalesce((hc ->> 'lessons_mandatory')::boolean, true)
     AND (hc ->> 'generate_lessons_on_dlp_close')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/handover_chain/generate_lessons_on_dlp_close', 'code', 'invalid',
        'message', 'Approved lessons are required before DLP close, so lessons must be generated at warranty approval, not only at close.'))));
  END IF;
  SELECT value INTO before FROM public.settings WHERE key = 'automation.meeting_handover_chain' FOR UPDATE;
  after := jsonb_build_object('enabled', (p_cfg ->> 'enabled')::boolean,
    'meeting_actions', ma, 'handover_chain', hc,
    'version', coalesce((before ->> 'version')::int, 0) + 1);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('automation.meeting_handover_chain', after,
    'Meeting actions to tasks and the Readiness/Handover to As-Built to Warranty/DLP to Lessons chain (999996): OFF by default; strict gates inside once enabled.', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  PERFORM public.log_audit_write('chain_settings_update', 'setting', 'automation.meeting_handover_chain',
    before, after, btrim(p_reason));
  -- Enabling/fixing the settings re-opens every blocked/skipped/dead
  -- chain step and drains it now (the tower gate inside the drain
  -- still suppresses fail-closed while the tower is off).
  IF (after ->> 'enabled')::boolean THEN
    PERFORM public.chain_reevaluate(NULL, NULL);
    BEGIN
      PERFORM set_config('app.chain_emit', '1', true);
      PERFORM public.chain_outbox_drain(500);
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'chain drain after settings save deferred to the Outbox: %', SQLERRM;
    END;
  END IF;
  RETURN public.admin_chain_settings_json();
END $$;

-- ---------------------------------------------------------------------------
-- 2. Link fields + declarations (existing register_links / record_links).
-- ---------------------------------------------------------------------------
-- The link field goes into the last existing section of its register,
-- after the last field (the 1081 pattern): a new 'Links' section has no
-- form part, so a generated record carrying the link fails validation.
INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM public.register_fields f
                  WHERE f.register_key = v.register_key
                    AND f.code NOT IN ('readiness_record_id', 'warranty_record_id')
                  ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM public.register_fields f WHERE f.register_key = v.register_key), 0) + 5
  FROM (VALUES
    ('as_built', 'readiness_record_id', 'Readiness / Handover Record', 'سجل الجاهزية والتسليم'),
    ('warranty_dlp', 'readiness_record_id', 'Readiness / Handover Record', 'سجل الجاهزية والتسليم'),
    ('lessons_learned', 'warranty_record_id', 'Warranty / DLP Record', 'سجل الضمان وفترة العيوب'),
    ('lessons_learned', 'readiness_record_id', 'Readiness / Handover Record', 'سجل الجاهزية والتسليم')
  ) v(register_key, code, label_en, label_ar)
 WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

-- Rows an earlier run of this migration already placed in 'Links' move
-- to the last existing section of their register the same way.
UPDATE public.register_fields rf
   SET section = coalesce((SELECT f.section FROM public.register_fields f
                            WHERE f.register_key = rf.register_key
                              AND f.code NOT IN ('readiness_record_id', 'warranty_record_id')
                            ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), rf.section)
 WHERE (rf.register_key, rf.code) IN (VALUES
         ('as_built', 'readiness_record_id'),
         ('warranty_dlp', 'readiness_record_id'),
         ('lessons_learned', 'warranty_record_id'),
         ('lessons_learned', 'readiness_record_id'))
   AND rf.section = 'Links';

-- Q113: the readiness/handover link belongs to both As-Built parts
-- (like part_not_applicable / na_reason), never to the TE part alone:
-- the chain stamps it on the pre-existing record of either part and
-- generates the entry carrying only this link.
CREATE OR REPLACE FUNCTION public.p4a_as_built_part(p_code text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN p_code IN ('part_not_applicable', 'na_reason', 'readiness_record_id') THEN 'both'
    WHEN p_code IN ('cw_as_built_submitted', 'cw_submitted_date') THEN 'cw_part'
    WHEN p_code LIKE 'q\_%' THEN coalesce((SELECT CASE a.section WHEN 'cw' THEN 'cw_part' ELSE 'te_part' END FROM public.as_built_items a WHERE 'q_' || lower(a.code) = p_code), 'te_part')
    ELSE 'te_part' END
$$;

INSERT INTO public.register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('as_built', 'readiness_record_id', 'readiness_handover', NULL::text, true, ARRAY['om_acceptance_date']::text[], false, 1311),
  ('warranty_dlp', 'readiness_record_id', 'readiness_handover', NULL::text, true, ARRAY['om_acceptance_date']::text[], false, 1312),
  ('lessons_learned', 'warranty_record_id', 'warranty_dlp', NULL::text, true, ARRAY['warranty_kind', 'serial_no']::text[], false, 1313),
  ('lessons_learned', 'readiness_record_id', 'readiness_handover', NULL::text, true, ARRAY['om_acceptance_date']::text[], false, 1314)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.register_key)
   AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

INSERT INTO public.link_types (code, name_en, name_ar, from_kind, to_kind, source, sort_order) VALUES
  ('handover_chain', 'Handover chain', 'سلسلة التسليم', 'register_record', 'register_record', 'feature_table', 60),
  ('meeting_action_task', 'Meeting action task', 'مهمة إجراء اجتماع', 'register_record', 'task', 'feature_table', 61)
ON CONFLICT (code) DO NOTHING;

SELECT public.tpl_sync_all();

-- ---------------------------------------------------------------------------
-- 3. The one Outbox: enqueue (dedupe) + chain drain (retry/dead-letter).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.chain_enqueue(p_source text, p_event text, p_subject jsonb, p_dedupe text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_seq bigint; o public.automation_event_outbox;
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  -- Item 19: the direct insert never bypasses an OFF gate. Chain off or
  -- automation event_intake off queues nothing and fires nothing, exactly
  -- as automation_emit_event; the row is parked at infinity so the
  -- generic automation_outbox_drain can never consume a chain step as a
  -- flow dispatch -- chain_outbox_drain is the sole drain owner and
  -- unparks its own rows only while every gate is on.
  IF NOT coalesce((public.chain_settings() ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'off', 'reason', 'chain_off',
      'dedupe_key', p_dedupe, 'can_execute', false);
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake') THEN
    RETURN jsonb_build_object('status', 'off', 'reason', 'event_intake_off',
      'dedupe_key', p_dedupe, 'can_execute', false);
  END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, origin_actor, correlation_id, hop_depth, max_hop_depth, available_at)
  VALUES (p_dedupe, p_source, p_event, coalesce(p_subject, '{}'::jsonb),
          public.automation_event_subject_key(coalesce(p_subject, '{}'::jsonb), p_dedupe),
          coalesce(public.app_actor()::text, p_source), gen_random_uuid(), 0, 8,
          'infinity'::timestamptz)
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING seq INTO v_seq;
  -- The emitting trigger drains immediately: mark this subject so
  -- the drain runs it first instead of an older backlog row.
  PERFORM set_config('app.chain_subject',
    public.automation_event_subject_key(coalesce(p_subject, '{}'::jsonb), p_dedupe), true);
  IF v_seq IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'queued', 'seq', v_seq, 'dedupe_key', p_dedupe);
  END IF;
  SELECT * INTO o FROM public.automation_event_outbox WHERE dedupe_key = p_dedupe FOR UPDATE;
  -- Recovery: a blocked/skipped step (parked pending, or a legacy
  -- done row carrying a blocked/skipped result) and a dead step are
  -- re-opened by re-emitting the same occurrence; only a genuinely
  -- completed step is a duplicate.
  IF o.status = 'dead'
     OR coalesce(o.result ->> 'status', '') IN ('blocked', 'skipped', 'escalated', 'parked')
     OR o.result ? 'blocked' OR o.result ? 'skipped' THEN
    UPDATE public.automation_event_outbox
       SET status = 'pending', attempts = 0, available_at = 'infinity'::timestamptz,
           result = jsonb_build_object('status', 'parked', 'reason', 'reopened'),
           processed_at = NULL, updated_at = now()
     WHERE id = o.id;
    RETURN jsonb_build_object('status', 'requeued', 'seq', o.seq, 'dedupe_key', p_dedupe);
  END IF;
  RETURN jsonb_build_object('status', 'duplicate', 'seq', o.seq, 'dedupe_key', p_dedupe);
END $$;

-- Re-open blocked/skipped/dead chain steps for one site/record (or all
-- of them when both are NULL, e.g. a settings save) so the next drain
-- re-evaluates them against the fixed fact. Returns rows re-opened.
CREATE OR REPLACE FUNCTION public.chain_reevaluate(p_site uuid, p_record uuid)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  UPDATE public.automation_event_outbox o
     SET status = 'pending', attempts = 0, available_at = 'infinity'::timestamptz,
         result = jsonb_build_object('status', 'parked', 'reason', 'reopened'),
         processed_at = NULL, updated_at = now()
   WHERE o.source IN ('meeting_chain', 'handover_chain')
     AND (o.status = 'dead'
          OR coalesce(o.result ->> 'status', '') IN ('blocked', 'skipped', 'escalated', 'parked')
          OR o.result ? 'blocked' OR o.result ? 'skipped')
     AND (p_site IS NULL AND p_record IS NULL
          OR (p_site IS NOT NULL AND o.subject ->> 'site_id' = p_site::text)
          OR (p_record IS NOT NULL AND o.subject ->> 'record_id' = p_record::text));
  GET DIAGNOSTICS n = ROW_COUNT;
  IF p_site IS NOT NULL THEN
    PERFORM set_config('app.chain_site', p_site::text, true);
  END IF;
  IF p_record IS NOT NULL THEN
    PERFORM set_config('app.chain_subject', p_record::text, true);
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.chain_escalate(p_kind text, p_subject jsonb, p_reason text, p_recipients uuid[])
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ids uuid[];
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  SELECT array_agg(DISTINCT u) INTO ids FROM unnest(coalesce(p_recipients, '{}'::uuid[])) u
   WHERE u IS NOT NULL AND EXISTS (SELECT 1 FROM public.users x
     WHERE x.id = u AND x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass);
  IF ids IS NOT NULL AND array_length(ids, 1) > 0 THEN
    PERFORM public.notify_emit(ids, 'alert_rule',
      'Automation chain needs attention',
      left(p_reason, 500), '/admin/settings/alerts/automation', NULL,
      nullif(p_subject ->> 'region_id', '')::int, 'sites', 'none', NULL);
  END IF;
  PERFORM public.log_audit_write('chain_escalation', p_kind,
    coalesce(p_subject ->> 'subject_id', p_subject ->> 'record_id', p_subject ->> 'action_id'),
    NULL, p_subject || jsonb_build_object('reason', p_reason), left(p_reason, 2000));
  RETURN jsonb_build_object('status', 'escalated', 'recoverable', true, 'reason', p_reason);
END $$;

-- One generated entry record of an existing register, or the one already
-- generated/linked for this chain step (dedupe in custom.chain + link field).
CREATE OR REPLACE FUNCTION public.chain_ensure_record(
  p_register text, p_site uuid, p_region int, p_data jsonb, p_dedupe text, p_source_entity uuid)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.register_definitions%ROWTYPE; rid uuid; eid uuid; who uuid := public.system_user_id();
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  SELECT * INTO d FROM public.register_definitions WHERE register_key = p_register AND is_active AND enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT r.entity_id INTO eid FROM public.register_records r
   WHERE r.register_key = p_register AND r.state <> 'voided'
     AND r.custom -> 'chain' ->> 'dedupe' = p_dedupe
   ORDER BY r.version_no DESC LIMIT 1;
  IF eid IS NOT NULL THEN RETURN eid; END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, site_id, region_id, is_global, is_current, state,
     levels_required, data, custom, created_by, level_opened_at, source)
  VALUES (eid, p_register, p_site, p_region, false, false, 'entry',
     d.approval_levels, coalesce(p_data, '{}'::jsonb),
     jsonb_build_object('chain', jsonb_build_object('dedupe', p_dedupe,
       'source_entity_id', p_source_entity, 'generated_at', now())),
     who, now(), 'automation')
  RETURNING id INTO rid;
  PERFORM public.reg_step(rid, 1, 'create', who, NULL, NULL, 'entry', false, false);
  PERFORM public.reg_audit('register_record_create', rid, NULL, public.reg_snap(rid), NULL);
  RETURN eid;
END $$;

CREATE OR REPLACE FUNCTION public.chain_link(p_from uuid, p_to uuid, p_step text)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: internal-only chain function; never granted to the app role.
  INSERT INTO public.record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref)
  VALUES ('handover_chain', 'register_record', p_from, 'register_record', p_to, p_step)
  ON CONFLICT DO NOTHING
$$;

CREATE OR REPLACE FUNCTION public.chain_handover_complete(p_site uuid, p_cfg jsonb)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.register_records r
     WHERE r.register_key = 'readiness_handover' AND r.site_id = p_site
       AND r.is_current AND r.state = 'approved'
       AND (NOT coalesce((p_cfg ->> 'handover_requires_om_acceptance')::boolean, true)
            OR coalesce(r.data ->> 'om_acceptance_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
       AND (NOT coalesce((p_cfg ->> 'handover_requires_hoto')::boolean, true)
            OR coalesce(r.data ->> 'hoto_package_actual_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
$$;

-- ---------------------------------------------------------------------------
-- 4. Meeting action -> task (connect item or register meeting row).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.chain_meeting_task(p_subject jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.chain_settings(); ma jsonb := cfg -> 'meeting_actions';
  kind text := p_subject ->> 'kind';
  title text; owner uuid; due timestamptz; site uuid; region int; organizer uuid;
  def uuid; tid uuid; existing uuid; action_id uuid; meeting_id uuid;
  rec public.register_records%ROWTYPE; rowj jsonb;
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (ma ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('status', 'skipped', 'skipped', 'meeting_actions_off');
  END IF;
  IF kind = 'connect' THEN
    action_id := (p_subject ->> 'action_id')::uuid;
    SELECT x.title, x.owner_id, x.due_at, x.task_id, m.site_id, m.created_by, x.meeting_id
      INTO title, owner, due, existing, site, organizer, meeting_id
      FROM public.connect_meeting_action_items x
      JOIN public.connect_meetings m ON m.id = x.meeting_id
     WHERE x.id = action_id AND x.status = 'open' AND x.item_kind = 'action'
       AND (NOT x.extracted OR x.confirmed_by IS NOT NULL);
    IF NOT FOUND THEN
      -- Proposed (AI), rejected, done or unconfirmed: a human decides first.
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'not_confirmed_open_action');
    END IF;
    IF existing IS NOT NULL THEN
      RETURN jsonb_build_object('status', 'done', 'task_id', existing, 'already_linked', true);
    END IF;
  ELSIF kind = 'register' THEN
    SELECT * INTO rec FROM public.register_records
     WHERE entity_id = (p_subject ->> 'record_id')::uuid AND register_key = 'meetings'
       AND is_current AND state = 'approved';
    IF NOT FOUND THEN RETURN jsonb_build_object('status', 'skipped', 'skipped', 'meeting_not_approved'); END IF;
    SELECT x INTO rowj FROM jsonb_array_elements(coalesce(rec.data -> 'action_items_list', '[]'::jsonb)) x
     WHERE x ->> 'id' = p_subject ->> 'row_id' LIMIT 1;
    IF rowj IS NOT NULL AND coalesce(rowj ->> 'task_id', '') <> '' THEN
      RETURN jsonb_build_object('status', 'done', 'skipped', 'row_already_linked');
    END IF;
    IF rowj IS NULL
       OR lower(coalesce(rowj ->> 'status', 'open')) IN ('closed', 'done', 'cancelled', 'rejected') THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'row_closed_or_missing');
    END IF;
    title := nullif(btrim(rowj ->> 'description'), '');
    owner := CASE WHEN coalesce(rowj ->> 'owner', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  THEN (rowj ->> 'owner')::uuid END;
    due := CASE WHEN coalesce(rowj ->> 'due_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
                THEN (rowj ->> 'due_date')::timestamptz END;
    site := rec.site_id; region := rec.region_id; organizer := rec.created_by;
    meeting_id := rec.entity_id;
    SELECT t.id INTO existing FROM public.task_instances t
     WHERE t.values -> 'meeting_action' ->> 'dedupe' = p_subject ->> 'dedupe' LIMIT 1;
    IF existing IS NOT NULL THEN
      RETURN jsonb_build_object('status', 'done', 'task_id', existing, 'already_created', true);
    END IF;
  ELSE
    RETURN jsonb_build_object('status', 'done', 'skipped', 'unknown_kind');
  END IF;

  IF title IS NULL THEN
    RETURN public.chain_escalate('meeting_action', p_subject,
      'Meeting action has no title; no task was created.', ARRAY[organizer]);
  END IF;
  IF owner IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u
       WHERE u.id = owner AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass) THEN
    IF (ma ->> 'require_owner')::boolean OR ma ->> 'missing_owner_policy' IN ('escalate', 'block') THEN
      RETURN public.chain_escalate('meeting_action', p_subject,
        'Meeting action "' || left(title, 120) || '" has no active owner; no incomplete task was created. Assign an owner and it will be created on retry.',
        ARRAY[organizer]);
    END IF;
    owner := organizer;
  END IF;
  IF due IS NULL THEN
    IF (ma ->> 'require_due')::boolean OR ma ->> 'missing_due_policy' IN ('escalate', 'block') THEN
      RETURN public.chain_escalate('meeting_action', p_subject,
        'Meeting action "' || left(title, 120) || '" has no due date; no incomplete task was created.',
        ARRAY[organizer, owner]);
    END IF;
    due := now() + make_interval(days => coalesce((ma ->> 'default_due_days')::int, 7));
  END IF;
  IF site IS NULL THEN
    RETURN public.chain_escalate('meeting_action', p_subject,
      'Meeting action "' || left(title, 120) || '" has no site; tasks are site-scoped, so no task was created. Set the meeting site and it will be created on retry.',
      ARRAY[organizer, owner]);
  END IF;
  SELECT s.region_id INTO region FROM public.sites s WHERE s.id = site;
  IF region IS NULL THEN
    RETURN public.chain_escalate('meeting_action', p_subject,
      'Meeting action site was not found; no task was created.', ARRAY[organizer, owner]);
  END IF;
  IF nullif(ma ->> 'task_def_code', '') IS NOT NULL THEN
    SELECT id INTO def FROM public.task_definitions
     WHERE code = ma ->> 'task_def_code' AND is_active ORDER BY effective_from DESC LIMIT 1;
  END IF;
  IF def IS NULL THEN
    RETURN public.chain_escalate('meeting_action', p_subject,
      'No active task definition is configured for meeting actions (Settings > Automation centre > Meeting and handover chain: task_def_code); no task was created.',
      ARRAY[organizer, owner]);
  END IF;

  INSERT INTO public.task_instances
    (site_id, region_id, task_def_id, state, current_level, levels_required,
     ball_in_court_user_id, planned_date, due_date, values)
  VALUES (site, region, def, 'open', 1, 1, owner, due::date, due::date,
    jsonb_build_object('meeting_action', jsonb_build_object(
      'kind', kind, 'meeting_id', meeting_id, 'action_id', action_id,
      'record_id', CASE WHEN kind = 'register' THEN meeting_id END,
      'row_id', p_subject ->> 'row_id', 'dedupe', p_subject ->> 'dedupe',
      'title', title, 'owner_id', owner, 'due_at', due,
      'can_execute', false, 'source', 'human_confirmed_meeting_action')))
  RETURNING id INTO tid;

  IF kind = 'connect' THEN
    UPDATE public.connect_meeting_action_items
       SET task_id = tid, updated_at = now() WHERE id = action_id AND task_id IS NULL;
  ELSE
    INSERT INTO public.record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref)
    VALUES ('meeting_action_task', 'register_record', meeting_id, 'task', tid,
            'meetings.action_items_list:' || (p_subject ->> 'row_id'))
    ON CONFLICT DO NOTHING;
  END IF;
  IF (ma ->> 'notify_owner')::boolean AND owner IS NOT NULL THEN
    PERFORM public.notify_emit(ARRAY[owner], 'alert_rule',
      'Meeting action task created', left(title, 300),
      '/sites/' || site::text || '?task=' || tid::text, NULL, region, 'sites', 'none', NULL);
  END IF;
  PERFORM public.log_audit_write('chain_meeting_task_created', 'task', tid::text, NULL,
    jsonb_build_object('kind', kind, 'meeting_id', meeting_id, 'action_id', action_id,
      'title', title, 'owner_id', owner, 'due_at', due, 'site_id', site),
    'meeting action to task (999996)');
  RETURN jsonb_build_object('status', 'done', 'task_id', tid, 'created', true);
END $$;

-- ---------------------------------------------------------------------------
-- 5. Handover chain steps.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.chain_handover_step(p_event text, p_subject jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.chain_settings(); hc jsonb := cfg -> 'handover_chain';
  src public.register_records%ROWTYPE; child uuid; existing uuid; start_d date;
  reasons text[] := ARRAY[]::text[]; months int;
  linked_handover uuid; readiness_id text; esc jsonb;
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (hc ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('status', 'skipped', 'skipped', 'handover_chain_off');
  END IF;
  SELECT * INTO src FROM public.register_records
   WHERE entity_id = (p_subject ->> 'record_id')::uuid AND is_current AND state <> 'voided'
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND OR src.site_id IS NULL THEN
    RETURN jsonb_build_object('status', 'done', 'skipped', 'source_missing');
  END IF;

  IF p_event = 'handover_approved' AND src.register_key = 'readiness_handover' THEN
    IF NOT (hc ->> 'generate_as_built_on_handover_approved')::boolean THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_as_built_off');
    END IF;
    IF src.state <> 'approved' THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'handover_not_approved');
    END IF;
    -- Handover gate (folded #4446): required dates, N/A reason, and no
    -- open critical NCR for the site. A failed gate generates nothing;
    -- it is audited + escalated with the reasons and the approval
    -- itself is never blocked.
    IF (hc ->> 'handover_requires_om_acceptance')::boolean
       AND coalesce(src.data ->> 'om_acceptance_date', '') = '' THEN
      reasons := reasons || ARRAY['om_acceptance_date_missing'];
    END IF;
    IF (hc ->> 'handover_requires_hoto')::boolean
       AND coalesce(src.data ->> 'hoto_package_actual_date', '') = '' THEN
      reasons := reasons || ARRAY['hoto_package_date_missing'];
    END IF;
    IF lower(coalesce(src.data ->> 'om_checklist', '')) = 'n/a'
       AND btrim(coalesce(src.data ->> 'na_reason', '')) = '' THEN
      reasons := reasons || ARRAY['om_na_reason_missing'];
    END IF;
    IF coalesce((hc ->> 'block_on_open_critical_ncr')::boolean, true)
       AND EXISTS (SELECT 1 FROM public.register_records q
                    WHERE q.register_key = 'quality' AND q.record_type = 'ncr'
                      AND q.site_id = src.site_id AND q.state <> 'voided'
                      AND lower(coalesce(q.data ->> 'severity', '')) = 'critical'
                      AND lower(coalesce(q.data ->> 'ncr_status', 'open'))
                            NOT IN ('closed', 'verified', 'cancelled')
                      AND NOT EXISTS (SELECT 1 FROM public.register_records n
                                       WHERE n.entity_id = q.entity_id
                                         AND n.version_no > q.version_no)) THEN
      reasons := reasons || ARRAY['open_critical_ncr'];
    END IF;
    IF cardinality(reasons) > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('handover_chain_blocked', 'register_record', src.entity_id::text,
              jsonb_build_object('register_key', src.register_key,
                'site_id', src.site_id, 'reasons', to_jsonb(reasons),
                'can_execute', false),
              'Handover gate refused As-Built generation (migration 999996).');
      PERFORM public.chain_escalate('handover_chain', p_subject,
        'As-Built was not generated: the Handover gate refused (' ||
          array_to_string(reasons, ', ') || ').',
        ARRAY[src.created_by]);
      RETURN jsonb_build_object('status', 'blocked', 'blocked', 'handover_gate',
        'reasons', to_jsonb(reasons));
    END IF;
    SELECT r.entity_id INTO existing FROM public.register_records r
     WHERE r.register_key = 'as_built' AND r.site_id = src.site_id AND r.state <> 'voided'
       AND (r.data ->> 'readiness_record_id' = src.entity_id::text
            OR src.data ->> 'as_built_id' = r.entity_id::text)
     ORDER BY r.is_current DESC, r.version_no DESC, r.created_at, r.entity_id LIMIT 1;
    IF existing IS NULL THEN
      -- Reuse/link the one-per-site As-Built record (folded #4446).
      SELECT r.entity_id INTO existing FROM public.register_records r
       WHERE r.register_key = 'as_built' AND r.site_id = src.site_id
         AND r.state <> 'voided' AND r.is_current
       ORDER BY r.created_at, r.entity_id LIMIT 1;
    END IF;
    IF existing IS NOT NULL THEN
      -- Provenance on the pre-existing path too: stamp the handover
      -- link when it is missing (never overwrite an existing link).
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb)
                    || jsonb_build_object('readiness_record_id', src.entity_id::text),
             updated_at = now()
       WHERE entity_id = existing AND is_current AND state <> 'voided'
         AND coalesce(data ->> 'readiness_record_id', '') = '';
    END IF;
    child := coalesce(existing, public.chain_ensure_record('as_built', src.site_id, src.region_id,
      jsonb_build_object('readiness_record_id', src.entity_id::text),
      'handover:' || src.entity_id::text || ':as_built', src.entity_id));
    PERFORM public.chain_link(src.entity_id, child, 'readiness_handover->as_built');
    RETURN jsonb_build_object('status', 'done', 'as_built_entity_id', child,
      'created', existing IS NULL);

  ELSIF p_event = 'as_built_approved' AND src.register_key = 'as_built' THEN
    IF NOT (hc ->> 'generate_warranty_on_as_built_approved')::boolean THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_warranty_off');
    END IF;
    IF src.state <> 'approved' THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'as_built_not_approved');
    END IF;
    IF (hc ->> 'require_handover_complete_before_warranty')::boolean
       AND NOT public.chain_handover_complete(src.site_id, hc) THEN
      esc := public.chain_escalate('handover_chain', p_subject,
        'Warranty/DLP was not opened: Readiness/Handover for this site is incomplete (approved record with O&M acceptance and HOTO dates is required by the chain settings).',
        ARRAY[src.created_by]);
      RETURN jsonb_build_object('status', 'blocked', 'blocked', 'handover_incomplete',
        'reason', esc ->> 'reason');
    END IF;
    SELECT r.entity_id INTO existing FROM public.register_records r
     WHERE r.register_key = 'warranty_dlp' AND r.site_id = src.site_id AND r.state <> 'voided'
       AND r.data ->> 'as_built_record_id' = src.entity_id::text
     ORDER BY r.is_current DESC, r.version_no DESC, r.created_at, r.entity_id LIMIT 1;
    -- Deterministic handover for start_date/provenance: the handover
    -- linked to this As-Built first, then the latest approved one.
    SELECT r.entity_id,
           coalesce(
             CASE WHEN coalesce(r.data ->> 'om_acceptance_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  THEN (r.data ->> 'om_acceptance_date')::date END,
             CASE WHEN coalesce(r.data ->> 'hoto_package_actual_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  THEN (r.data ->> 'hoto_package_actual_date')::date END)
      INTO linked_handover, start_d FROM public.register_records r
     WHERE r.register_key = 'readiness_handover' AND r.site_id = src.site_id
       AND r.is_current AND r.state = 'approved'
     ORDER BY (r.entity_id::text = coalesce(src.data ->> 'readiness_record_id', '')
               OR coalesce(r.data ->> 'as_built_id', '') = src.entity_id::text) DESC,
              r.approved_at DESC NULLS LAST, r.created_at, r.entity_id
     LIMIT 1;
    start_d := coalesce(start_d, src.approved_at::date, public.cal_today());
    readiness_id := coalesce(nullif(src.data ->> 'readiness_record_id', ''),
                             linked_handover::text);
    IF readiness_id IS NOT NULL THEN
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb)
                    || jsonb_build_object('readiness_record_id', readiness_id),
             updated_at = now()
       WHERE entity_id = src.entity_id AND is_current
         AND coalesce(data ->> 'readiness_record_id', '') = '';
    END IF;
    IF existing IS NOT NULL THEN
      UPDATE public.register_records
         SET data = jsonb_build_object('as_built_record_id', src.entity_id::text,
                      'readiness_record_id', readiness_id)
                    || coalesce(data, '{}'::jsonb),
             updated_at = now()
       WHERE entity_id = existing AND is_current AND state <> 'voided';
    END IF;
    months := least(greatest(coalesce((hc ->> 'warranty_months')::int, 12), 1), 240);
    child := coalesce(existing, public.chain_ensure_record('warranty_dlp', src.site_id, src.region_id,
      jsonb_build_object('warranty_kind', 'SiteDlp',
        'start_basis', hc ->> 'warranty_start_basis',
        'start_date', start_d::text,
        'months', months,
        'end_date', (start_d + make_interval(months => months))::date::text,
        'claim_status', 'None',
        'as_built_record_id', src.entity_id::text,
        'readiness_record_id', readiness_id,
        'remark', 'Generated from the approved As-Built record (handover chain 999996).'),
      'as_built:' || src.entity_id::text || ':warranty_dlp', src.entity_id));
    PERFORM public.chain_link(src.entity_id, child, 'as_built->warranty_dlp');
    RETURN jsonb_build_object('status', 'done', 'warranty_entity_id', child,
      'created', existing IS NULL);

  ELSIF p_event IN ('warranty_approved', 'dlp_closed') AND src.register_key = 'warranty_dlp' THEN
    IF p_event = 'warranty_approved'
       AND NOT (hc ->> 'generate_lessons_on_warranty_approved')::boolean
       AND NOT coalesce((hc ->> 'lessons_mandatory')::boolean, true) THEN
      -- Mandatory lessons (folded #4446): while lessons_mandatory is on,
      -- generate_lessons_on_warranty_approved=false cannot switch the
      -- draft off.
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_lessons_off');
    END IF;
    IF p_event = 'dlp_closed'
       AND NOT (hc ->> 'generate_lessons_on_dlp_close')::boolean THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_lessons_on_close_off');
    END IF;
    SELECT r.entity_id INTO existing FROM public.register_records r
     WHERE r.register_key = 'lessons_learned' AND r.site_id = src.site_id AND r.state <> 'voided'
       AND r.data ->> 'warranty_record_id' = src.entity_id::text
     ORDER BY r.is_current DESC, r.version_no DESC, r.created_at, r.entity_id LIMIT 1;
    -- Provenance: warranty link first, then the As-Built link, then
    -- the site handover (linked to that As-Built first, latest
    -- approved next) when the warranty carries no readiness link.
    readiness_id := nullif(src.data ->> 'readiness_record_id', '');
    IF readiness_id IS NULL AND coalesce(src.data ->> 'as_built_record_id', '') <> '' THEN
      SELECT nullif(r.data ->> 'readiness_record_id', '') INTO readiness_id
        FROM public.register_records r
       WHERE r.entity_id::text = src.data ->> 'as_built_record_id'
         AND r.register_key = 'as_built' AND r.state <> 'voided'
       ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1;
    END IF;
    IF readiness_id IS NULL THEN
      SELECT r.entity_id::text INTO readiness_id FROM public.register_records r
       WHERE r.register_key = 'readiness_handover' AND r.site_id = src.site_id
         AND r.is_current AND r.state = 'approved'
       ORDER BY (coalesce(r.data ->> 'as_built_id', '')
                   = coalesce(src.data ->> 'as_built_record_id', '')) DESC,
                r.approved_at DESC NULLS LAST, r.created_at, r.entity_id
       LIMIT 1;
    END IF;
    IF readiness_id IS NOT NULL THEN
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb)
                    || jsonb_build_object('readiness_record_id', readiness_id),
             updated_at = now()
       WHERE entity_id = src.entity_id AND is_current
         AND coalesce(data ->> 'readiness_record_id', '') = '';
    END IF;
    IF existing IS NOT NULL THEN
      UPDATE public.register_records
         SET data = jsonb_build_object('warranty_record_id', src.entity_id::text,
                      'readiness_record_id', readiness_id)
                    || coalesce(data, '{}'::jsonb),
             updated_at = now()
       WHERE entity_id = existing AND is_current AND state <> 'voided';
    END IF;
    child := coalesce(existing, public.chain_ensure_record('lessons_learned', src.site_id, src.region_id,
      jsonb_build_object('lesson_date', public.cal_today()::text,
        'title', 'Lessons from handover, as-built and warranty/DLP',
        'category', 'Quality',
        'source', 'handover_chain',
        'description', 'Mandatory lessons draft generated when the Warranty/DLP record was approved; complete what happened, the lesson and the recommendation before approval.',
        'lesson', 'To be completed by the lesson owner.',
        'warranty_record_id', src.entity_id::text,
        'readiness_record_id', readiness_id),
      'warranty:' || src.entity_id::text || ':lessons_learned', src.entity_id));
    PERFORM public.chain_link(src.entity_id, child, 'warranty_dlp->lessons_learned');
    RETURN jsonb_build_object('status', 'done', 'lessons_entity_id', child,
      'created', existing IS NULL);
  END IF;
  RETURN jsonb_build_object('status', 'done', 'skipped', 'unknown_step');
END $$;

CREATE OR REPLACE FUNCTION public.chain_handle(p_source text, p_event text, p_subject jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  IF p_source = 'meeting_chain' THEN RETURN public.chain_meeting_task(p_subject); END IF;
  IF p_source = 'handover_chain' THEN RETURN public.chain_handover_step(p_event, p_subject); END IF;
  RETURN jsonb_build_object('status', 'done', 'skipped', 'unknown_source');
END $$;

-- Drain chain events from the one Outbox, in seq order with head-of-line per
-- subject (4298 contract), retry/backoff/dead-letter from the existing
-- orchestration settings. Callers: the emitting trigger (immediate), the
-- daily automation_flows job, or a System Admin door. Never the app role alone.
CREATE OR REPLACE FUNCTION public.chain_outbox_drain(p_limit integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; ocfg jsonb; lim int; max_att int; retry_min int;
  o public.automation_event_outbox; res jsonb; tower_gate jsonb; parked_n int := 0;
  seen int := 0; done_n int := 0; retry_n int := 0; dead_n int := 0; blocked_n int := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows'
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_event_bus'
     AND coalesce(current_setting('app.chain_emit', true), '') <> '1'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION 'chain_outbox_drain: the automation job, the chain intake or a System Admin required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  cfg := public.chain_settings();
  -- Explicit tower gate (999998 policy): the tower master /
  -- automation_flows switch governs the chain too, fail-closed when
  -- the gate itself is unreadable. Suppressed rows stay pending,
  -- parked so no other drain fires them, attempts unchanged in
  -- meaning (never done, never dead); re-enabling the tower lets
  -- the next chain drain unpark and run them.
  BEGIN
    tower_gate := public.automation_tower_flows_gate();
  EXCEPTION WHEN OTHERS THEN
    tower_gate := jsonb_build_object('allowed', false, 'suppressed', true,
      'engine', 'automation_flows', 'decision', 'suppressed',
      'reason', 'tower_gate_unavailable');
  END;
  IF NOT (cfg ->> 'enabled')::boolean
     OR NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox')
     OR coalesce((tower_gate ->> 'allowed')::boolean, false) IS NOT TRUE THEN
    UPDATE public.automation_event_outbox
       SET available_at = 'infinity'::timestamptz, updated_at = now(),
           result = jsonb_build_object('status', 'parked',
             'reason', CASE WHEN NOT (cfg ->> 'enabled')::boolean THEN 'chain_off'
                            WHEN NOT public.automation_orchestration_enabled('event_intake')
                              THEN 'event_intake_off'
                            WHEN NOT public.automation_orchestration_enabled('outbox')
                              THEN 'outbox_off'
                            ELSE tower_gate ->> 'reason' END,
             'tower_gate', tower_gate)
     WHERE source IN ('meeting_chain', 'handover_chain')
       AND status = 'pending'
       AND (available_at <= now() OR result IS NULL);
    GET DIAGNOSTICS parked_n = ROW_COUNT;
    IF parked_n > 0 AND (cfg ->> 'enabled')::boolean THEN
      PERFORM public.log_audit_write('chain_tower_suppressed', 'automation_flow', NULL,
        NULL, jsonb_build_object('engine', 'automation_flows',
          'decision', 'suppressed', 'reason', tower_gate ->> 'reason',
          'parked', parked_n, 'can_execute', false),
        'tower switch suppressed the meeting/handover chain drain (999996/999998)');
    END IF;
    RETURN jsonb_build_object('status',
      CASE WHEN NOT (cfg ->> 'enabled')::boolean THEN 'off' ELSE 'suppressed' END,
      'suppressed', (cfg ->> 'enabled')::boolean,
      'tower_gate', tower_gate, 'parked', parked_n,
      'seen', 0, 'done', 0, 'retry', 0, 'dead', 0, 'blocked', 0);
  END IF;
  IF coalesce(current_setting('app.chain_draining', true), '') = '1' THEN
    RETURN jsonb_build_object('status', 'already_draining', 'seen', 0, 'done', 0, 'retry', 0, 'dead', 0);
  END IF;
  -- Tower and chain are on. Chain rows are never unparked to a due
  -- available_at: they stay at infinity for their whole pending life
  -- and this drain selects the due ones directly below (fresh result
  -- NULL, parked by an earlier suppression/off period, or a retry
  -- whose instant has passed; blocked/skipped rows stay parked until
  -- their blocking fact is fixed and they are re-opened). A batch
  -- limit exit therefore leaves the remainder invisible to the
  -- generic automation_outbox_drain, which also excludes the chain
  -- sources explicitly (patched below): one Outbox, one drain owner
  -- per source, never a chain step fired as a flow dispatch.
  PERFORM set_config('app.chain_draining', '1', true);
  SELECT value INTO ocfg FROM public.settings WHERE key = 'automation.orchestration';
  lim := least(greatest(coalesce(p_limit, (ocfg ->> 'outbox_batch')::int, 100), 1), 500);
  max_att := least(greatest(coalesce((ocfg ->> 'outbox_max_attempts')::int, 5), 1), 20);
  retry_min := least(greatest(coalesce((ocfg ->> 'outbox_retry_minutes')::int, 15), 1), 1440);
  LOOP
    EXIT WHEN seen >= lim;
    SELECT x.* INTO o FROM public.automation_event_outbox x
     WHERE x.source IN ('meeting_chain', 'handover_chain')
       AND x.status = 'pending'
       AND (x.result IS NULL OR x.result ->> 'status' = 'parked'
            OR (x.result ? 'retry_after'
                AND (x.result ->> 'retry_after')::timestamptz <= now())
            OR (x.available_at <= now()
                AND coalesce(x.result ->> 'status', '')
                    NOT IN ('blocked', 'skipped', 'escalated')))
       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e
                        WHERE e.source IN ('meeting_chain', 'handover_chain')
                          AND e.subject_key = x.subject_key AND e.status = 'pending'
                          AND e.seq < x.seq
                          AND (e.result IS NULL OR e.result ->> 'status' = 'parked'
                               OR (e.result ? 'retry_after'
                                   AND (e.result ->> 'retry_after')::timestamptz <= now())
                               OR (e.available_at <= now()
                                   AND coalesce(e.result ->> 'status', '')
                                       NOT IN ('blocked', 'skipped', 'escalated'))))
     ORDER BY (x.subject_key = coalesce(current_setting('app.chain_subject', true), '')) DESC,
              (x.subject ->> 'site_id' = coalesce(current_setting('app.chain_site', true), '')) DESC,
              x.seq LIMIT 1 FOR UPDATE SKIP LOCKED;
    EXIT WHEN NOT FOUND;
    seen := seen + 1;
    BEGIN
      res := public.chain_handle(o.source, o.event, o.subject);
    EXCEPTION WHEN OTHERS THEN
      res := jsonb_build_object('status', 'escalated', 'reason', left(SQLERRM, 500));
    END;
    IF coalesce(res ->> 'status', '') = 'done' THEN
      UPDATE public.automation_event_outbox SET status = 'done', attempts = attempts + 1,
        result = res, last_error = NULL, processed_at = now(), updated_at = now() WHERE id = o.id;
      done_n := done_n + 1;
    ELSIF coalesce(res ->> 'status', '') IN ('blocked', 'skipped')
       OR (res ->> 'status' = 'escalated' AND coalesce((res ->> 'recoverable')::boolean, false)) THEN
      -- Blocked/skipped is never done: park the row pending with the
      -- reasons visible; fixing the fact (date, NCR, settings, source
      -- record) or an admin replay re-opens it for re-evaluation.
      UPDATE public.automation_event_outbox SET status = 'pending', attempts = attempts + 1,
        result = res, processed_at = NULL, available_at = 'infinity'::timestamptz,
        last_error = left(coalesce(res ->> 'reason', res ->> 'blocked', res ->> 'skipped',
          res -> 'reasons' ->> 0, 'blocked'), 500),
        updated_at = now() WHERE id = o.id;
      blocked_n := blocked_n + 1;
    ELSIF o.attempts + 1 >= max_att THEN
      UPDATE public.automation_event_outbox SET status = 'dead', attempts = attempts + 1,
        result = res, last_error = left(coalesce(res ->> 'reason', 'escalated'), 500),
        processed_at = now(), updated_at = now() WHERE id = o.id;
      dead_n := dead_n + 1;
    ELSE
      -- Parked at infinity with the retry instant in result: the generic
      -- drain never consumes a chain row, chain drain unparks when due.
      UPDATE public.automation_event_outbox SET attempts = attempts + 1,
        result = res || jsonb_build_object('retry_after',
          now() + make_interval(mins => retry_min)),
        last_error = left(coalesce(res ->> 'reason', 'escalated'), 500),
        available_at = 'infinity'::timestamptz, updated_at = now() WHERE id = o.id;
      retry_n := retry_n + 1;
    END IF;
  END LOOP;
  PERFORM set_config('app.chain_draining', '', true);
  RETURN jsonb_build_object('status', 'ok', 'seen', seen, 'done', done_n,
    'retry', retry_n, 'dead', dead_n, 'blocked', blocked_n,
    'tower_gate', tower_gate);
END $$;

-- Sole drain owner, enforced on the generic side too: the generic
-- automation_outbox_drain (4298/99994, tower-gated in 999998) must
-- never fire a meeting/handover chain row as a flow dispatch and
-- never auto-replay a dead chain row back to a due pending row.
-- Chain rows stay parked at infinity (above) and this exclusion is
-- the second lock for legacy due/dead rows. Patched on the stored
-- text with exact anchors; a missing anchor fails loudly. The
-- 999998 tower anchors (declare, off-gate, dispatch line) are
-- untouched, so that later patch still lands on this body, and on a
-- database where 999998 already ran this patch still applies once.
DO $chain_sole_drain_patch$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.automation_outbox_drain(integer)'::regprocedure);
  IF position('meeting_chain' IN def) = 0 THEN
    IF position($a1$      WHERE x.status = 'dead'$a1$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: chain dead-letter anchor was not found';
    END IF;
    def := replace(def, $a1$      WHERE x.status = 'dead'$a1$,
      $r1$      WHERE x.status = 'dead'
        AND x.source NOT IN ('meeting_chain', 'handover_chain')$r1$);
    IF position($a2$     WHERE x.status = 'pending' AND x.available_at <= now()
       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e
                        WHERE e.subject_key = x.subject_key AND e.status = 'pending' AND e.seq < x.seq)$a2$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: chain loop anchor was not found';
    END IF;
    def := replace(def, $a2$     WHERE x.status = 'pending' AND x.available_at <= now()
       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e
                        WHERE e.subject_key = x.subject_key AND e.status = 'pending' AND e.seq < x.seq)$a2$,
      $r2$     WHERE x.status = 'pending' AND x.available_at <= now()
       AND x.source NOT IN ('meeting_chain', 'handover_chain')
       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e
                        WHERE e.subject_key = x.subject_key AND e.status = 'pending' AND e.seq < x.seq
                          AND e.source NOT IN ('meeting_chain', 'handover_chain'))$r2$);
    IF position($a3$  SELECT count(*) INTO blocked_n FROM public.automation_event_outbox x
   WHERE x.status = 'pending' AND x.available_at <= now()$a3$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: chain blocked-count anchor was not found';
    END IF;
    def := replace(def, $a3$  SELECT count(*) INTO blocked_n FROM public.automation_event_outbox x
   WHERE x.status = 'pending' AND x.available_at <= now()$a3$,
      $r3$  SELECT count(*) INTO blocked_n FROM public.automation_event_outbox x
   WHERE x.status = 'pending' AND x.available_at <= now()
     AND x.source NOT IN ('meeting_chain', 'handover_chain')$r3$);
    IF position('meeting_chain' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: chain sole-drain patch did not land';
    END IF;
    EXECUTE def;
  END IF;
END $chain_sole_drain_patch$;

-- Admin replay of one dead/escalated chain event (reason, audited, idempotent).
CREATE OR REPLACE FUNCTION public.admin_chain_replay(p_seq bigint, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.automation_event_outbox;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin replays chain events.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO o FROM public.automation_event_outbox
   WHERE seq = p_seq AND source IN ('meeting_chain', 'handover_chain') FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found', 'seq', p_seq); END IF;
  IF o.status = 'done'
     AND coalesce(o.result ->> 'status', '') NOT IN ('blocked', 'skipped', 'escalated', 'parked')
     AND NOT (o.result ? 'blocked') AND NOT (o.result ? 'skipped') THEN
    RETURN jsonb_build_object('status', 'already_done', 'seq', p_seq, 'result', o.result);
  END IF;
  UPDATE public.automation_event_outbox
     SET status = 'pending', attempts = 0, available_at = 'infinity'::timestamptz, result = jsonb_build_object('status', 'parked', 'reason', 'reopened'), processed_at = NULL, updated_at = now()
   WHERE id = o.id;
  PERFORM public.log_audit_write('chain_event_replay', 'automation_event_outbox', p_seq::text,
    jsonb_build_object('status', o.status), jsonb_build_object('status', 'pending'), btrim(p_reason));
  PERFORM set_config('app.chain_emit', '1', true);
  PERFORM set_config('app.chain_subject', o.subject_key, true);
  RETURN jsonb_build_object('status', 'requeued', 'seq', p_seq,
    'drain', public.chain_outbox_drain(50));
END $$;

-- Status for one meeting action / chain record. Visibility is re-checked:
-- a non-participant or a user who cannot read the record gets not_found.
CREATE OR REPLACE FUNCTION public.chain_status_json(p_kind text, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x public.connect_meeting_action_items%ROWTYPE; r public.register_records%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_kind = 'meeting_action' THEN
    SELECT * INTO x FROM public.connect_meeting_action_items WHERE id = p_id;
    IF NOT FOUND OR (NOT public.meeting_is_participant(x.meeting_id)
                     AND x.owner_id IS DISTINCT FROM public.app_actor()) THEN
      PERFORM public.wf_err('not_found');
    END IF;
    RETURN jsonb_build_object('kind', p_kind, 'action_id', x.id, 'status', x.status,
      'extracted', x.extracted, 'confirmed_by', x.confirmed_by, 'task_id', x.task_id,
      'can_execute', false,
      'outbox', (SELECT jsonb_build_object('seq', o.seq, 'status', o.status,
                    'attempts', o.attempts, 'last_error', o.last_error, 'result', o.result)
                   FROM public.automation_event_outbox o
                  WHERE o.dedupe_key = 'meeting-action:' || x.id::text));
  ELSIF p_kind = 'record' THEN
    SELECT * INTO r FROM public.register_records
     WHERE entity_id = p_id AND is_current AND state <> 'voided'
     ORDER BY version_no DESC LIMIT 1;
    IF NOT FOUND OR NOT public.app_region_read(r.is_global, r.region_id) THEN
      PERFORM public.wf_err('not_found');
    END IF;
    RETURN jsonb_build_object('kind', p_kind, 'record_id', r.entity_id,
      'register_key', r.register_key, 'state', r.state,
      'links', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'link_type', l.link_type, 'from_id', l.from_id, 'to_kind', l.to_kind,
                    'to_id', l.to_id, 'source_ref', l.source_ref) ORDER BY l.created_at)
                   FROM public.record_links l
                  WHERE (l.from_kind = 'register_record' AND l.from_id = r.entity_id)
                     OR (l.to_kind = 'register_record' AND l.to_id = r.entity_id)), '[]'::jsonb),
      'outbox', coalesce((SELECT jsonb_agg(jsonb_build_object('seq', o.seq, 'event', o.event,
                    'status', o.status, 'attempts', o.attempts, 'last_error', o.last_error)
                    ORDER BY o.seq)
                   FROM public.automation_event_outbox o
                  WHERE o.source IN ('meeting_chain', 'handover_chain')
                    AND o.subject ->> 'record_id' = r.entity_id::text), '[]'::jsonb));
  END IF;
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
    jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'kind is meeting_action or record.'))));
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- 6. Triggers: emit into the Outbox, then drain immediately (failure stays
--    in the Outbox; it never fails the human's own write).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.chain_connect_action_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.chain_settings(); ma jsonb;
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  ma := cfg -> 'meeting_actions';
  IF public.app_is_seeding() OR NOT (cfg ->> 'enabled')::boolean
     OR NOT (ma ->> 'enabled')::boolean THEN RETURN NEW; END IF;
  IF NEW.status <> 'open' OR NEW.item_kind <> 'action' OR NEW.task_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.extracted AND NEW.confirmed_by IS NULL THEN RETURN NEW; END IF;
  IF NEW.extracted AND NOT (ma ->> 'create_task_on_confirm')::boolean THEN RETURN NEW; END IF;
  IF NOT NEW.extracted AND NOT (ma ->> 'create_task_on_manual_add')::boolean THEN RETURN NEW; END IF;
  PERFORM public.chain_enqueue('meeting_chain', 'meeting_action_confirmed',
    jsonb_build_object('kind', 'connect', 'action_id', NEW.id, 'subject_id', NEW.id::text,
      'meeting_id', NEW.meeting_id, 'dedupe', 'meeting-action:' || NEW.id::text),
    'meeting-action:' || NEW.id::text);
  BEGIN
    PERFORM set_config('app.chain_emit', '1', true);
    PERFORM public.chain_outbox_drain(50);
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'chain drain deferred to the Outbox: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS z_chain_connect_action ON public.connect_meeting_action_items;
CREATE TRIGGER z_chain_connect_action
  AFTER INSERT OR UPDATE OF status, owner_id, due_at, task_id, confirmed_by
  ON public.connect_meeting_action_items
  FOR EACH ROW EXECUTE FUNCTION public.chain_connect_action_trg();

-- Setting/fixing the meeting site re-opens its blocked action steps.
CREATE OR REPLACE FUNCTION public.chain_meeting_site_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.chain_settings(); ma jsonb; x record; enqueued boolean := false;
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  ma := cfg -> 'meeting_actions';
  IF public.app_is_seeding() OR NOT (cfg ->> 'enabled')::boolean
     OR NOT (ma ->> 'enabled')::boolean OR NEW.site_id IS NULL THEN RETURN NEW; END IF;
  FOR x IN SELECT a.id FROM public.connect_meeting_action_items a
            WHERE a.meeting_id = NEW.id AND a.status = 'open' AND a.item_kind = 'action'
              AND a.task_id IS NULL AND (NOT a.extracted OR a.confirmed_by IS NOT NULL) LOOP
    PERFORM public.chain_enqueue('meeting_chain', 'meeting_action_confirmed',
      jsonb_build_object('kind', 'connect', 'action_id', x.id, 'subject_id', x.id::text,
        'meeting_id', NEW.id, 'dedupe', 'meeting-action:' || x.id::text),
      'meeting-action:' || x.id::text);
    enqueued := true;
  END LOOP;
  IF enqueued THEN
    BEGIN
      PERFORM set_config('app.chain_emit', '1', true);
      PERFORM public.chain_outbox_drain(50);
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'chain drain deferred to the Outbox: %', SQLERRM;
    END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS z_chain_meeting_site ON public.connect_meetings;
CREATE TRIGGER z_chain_meeting_site
  AFTER UPDATE OF site_id ON public.connect_meetings
  FOR EACH ROW EXECUTE FUNCTION public.chain_meeting_site_trg();

CREATE OR REPLACE FUNCTION public.chain_register_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.chain_settings(); hc jsonb; ma jsonb; rowj jsonb; ev text; dedupe text; enqueued boolean := false; reopened int := 0;
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  hc := cfg -> 'handover_chain'; ma := cfg -> 'meeting_actions';
  IF public.app_is_seeding() OR NOT (cfg ->> 'enabled')::boolean THEN RETURN NEW; END IF;
  IF NEW.register_key = 'meetings' AND NEW.state = 'approved' AND NEW.is_current
     AND (ma ->> 'enabled')::boolean AND (ma ->> 'register_meetings_enabled')::boolean THEN
    FOR rowj IN SELECT x FROM jsonb_array_elements(coalesce(NEW.data -> 'action_items_list', '[]'::jsonb)) x LOOP
      IF coalesce(rowj ->> 'id', '') = '' OR coalesce(rowj ->> 'task_id', '') <> ''
         OR lower(coalesce(rowj ->> 'status', 'open')) IN ('closed', 'done', 'cancelled', 'rejected') THEN
        CONTINUE;
      END IF;
      dedupe := 'meeting-register-action:' || NEW.entity_id::text || ':' || (rowj ->> 'id');
      PERFORM public.chain_enqueue('meeting_chain', 'meeting_action_confirmed',
        jsonb_build_object('kind', 'register', 'record_id', NEW.entity_id,
          'subject_id', NEW.entity_id::text, 'row_id', rowj ->> 'id', 'dedupe', dedupe),
        dedupe);
      enqueued := true;
    END LOOP;
  END IF;
  -- Approval, and every later fix to an approved source record (a
  -- corrected handover date/reason, a completed warranty), re-emits
  -- the step: a blocked/skipped row re-opens, a completed step is a
  -- duplicate, so recovery needs no manual replay.
  IF (hc ->> 'enabled')::boolean AND NEW.state = 'approved' AND NEW.is_current THEN
    ev := CASE NEW.register_key
      WHEN 'readiness_handover' THEN 'handover_approved'
      WHEN 'as_built' THEN 'as_built_approved'
      WHEN 'warranty_dlp' THEN 'warranty_approved'
      ELSE NULL END;
    IF ev IS NOT NULL THEN
      dedupe := 'handover-chain:' || NEW.register_key || ':' || NEW.entity_id::text || ':' || ev;
      PERFORM public.chain_enqueue('handover_chain', ev,
        jsonb_build_object('record_id', NEW.entity_id, 'subject_id', NEW.entity_id::text,
          'register_key', NEW.register_key, 'site_id', NEW.site_id,
          'region_id', NEW.region_id, 'dedupe', dedupe),
        dedupe);
      enqueued := true;
    END IF;
  END IF;
  IF (hc ->> 'enabled')::boolean AND NEW.register_key = 'warranty_dlp' AND NEW.is_current
     AND coalesce(NEW.data ->> 'fac_date', '') <> '' THEN
    dedupe := 'handover-chain:warranty_dlp:' || NEW.entity_id::text || ':dlp_closed';
    PERFORM public.chain_enqueue('handover_chain', 'dlp_closed',
      jsonb_build_object('record_id', NEW.entity_id, 'subject_id', NEW.entity_id::text,
        'register_key', NEW.register_key, 'site_id', NEW.site_id,
        'region_id', NEW.region_id, 'dedupe', dedupe),
      dedupe);
    enqueued := true;
  END IF;
  -- A fixed blocking fact elsewhere on the site re-opens the parked
  -- steps: a critical NCR closed/verified/cancelled, or the handover
  -- completed for a warranty step that was blocked on it.
  IF TG_OP = 'UPDATE' AND NEW.site_id IS NOT NULL AND (
       (NEW.register_key = 'quality' AND NEW.record_type = 'ncr')
       OR NEW.register_key IN ('readiness_handover', 'as_built', 'warranty_dlp')) THEN
    reopened := public.chain_reevaluate(NEW.site_id, NEW.entity_id);
  END IF;
  IF enqueued OR reopened > 0 THEN
    BEGIN
      PERFORM set_config('app.chain_emit', '1', true);
      PERFORM public.chain_outbox_drain(50);
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'chain drain deferred to the Outbox: %', SQLERRM;
    END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS z_chain_register ON public.register_records;
CREATE TRIGGER z_chain_register
  AFTER INSERT OR UPDATE OF state, data ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.chain_register_trg();

-- Mandatory gates (settings-driven; only while the chain is enabled).
CREATE OR REPLACE FUNCTION public.chain_gate_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.chain_settings(); hc jsonb;
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  hc := cfg -> 'handover_chain';
  IF public.app_is_seeding() OR NOT (cfg ->> 'enabled')::boolean
     OR NOT (hc ->> 'enabled')::boolean OR NEW.register_key <> 'warranty_dlp'
     OR NEW.state = 'voided' OR NEW.site_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- Opening Warranty/DLP (a new record, or approval of an existing one).
  IF TG_OP = 'INSERT' OR (OLD.state IS DISTINCT FROM 'approved' AND NEW.state = 'approved') THEN
    IF (hc ->> 'require_handover_complete_before_warranty')::boolean
       AND NOT public.chain_handover_complete(NEW.site_id, hc) THEN
      RAISE EXCEPTION 'Warranty/DLP cannot open: Readiness/Handover for this site is incomplete (an approved handover with O&M acceptance and HOTO dates is required by Settings > Automation centre > Meeting and handover chain).'
        USING ERRCODE = 'check_violation';
    END IF;
    IF (hc ->> 'require_as_built_approved_before_warranty')::boolean
       AND NOT EXISTS (SELECT 1 FROM public.register_records r
                        WHERE r.register_key = 'as_built' AND r.site_id = NEW.site_id
                          AND r.is_current AND r.state = 'approved') THEN
      RAISE EXCEPTION 'Warranty/DLP cannot open: no approved As-Built record exists for this site (required by Settings > Automation centre > Meeting and handover chain).'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Closing DLP (fac_date first set) needs the Lessons record.
  IF coalesce(NEW.data ->> 'fac_date', '') <> ''
     AND (TG_OP = 'INSERT' OR coalesce(OLD.data ->> 'fac_date', '') = '')
     AND (hc ->> 'require_lessons_before_dlp_close')::boolean
     AND NOT EXISTS (SELECT 1 FROM public.register_records r
                      WHERE r.register_key = 'lessons_learned' AND r.site_id = NEW.site_id
                        AND r.state <> 'voided'
                        AND r.data ->> 'warranty_record_id' = NEW.entity_id::text
                        AND (NOT (hc ->> 'lessons_must_be_approved')::boolean
                             OR (r.is_current AND r.state = 'approved'))) THEN
    RAISE EXCEPTION 'DLP cannot close: the required Lessons Learned record for this warranty is missing or not approved (Settings > Automation centre > Meeting and handover chain).'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_chain_gate ON public.register_records;
CREATE TRIGGER a_chain_gate
  BEFORE INSERT OR UPDATE OF state, data ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.chain_gate_trg();

-- ---------------------------------------------------------------------------
-- 7. Grants: doors for the app role, handlers internal only.
-- ---------------------------------------------------------------------------
DO $$ DECLARE f text; r text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'chain_settings()', 'admin_chain_settings_json()', 'chain_reevaluate(uuid,uuid)',
    'admin_save_chain_settings(jsonb,text)', 'chain_enqueue(text,text,jsonb,text)',
    'chain_escalate(text,jsonb,text,uuid[])',
    'chain_ensure_record(text,uuid,integer,jsonb,text,uuid)',
    'chain_link(uuid,uuid,text)', 'chain_handover_complete(uuid,jsonb)',
    'chain_meeting_task(jsonb)', 'chain_handover_step(text,jsonb)',
    'chain_handle(text,text,jsonb)', 'chain_outbox_drain(integer)',
    'admin_chain_replay(bigint,text)', 'chain_status_json(text,uuid)',
    'chain_connect_action_trg()', 'chain_meeting_site_trg()', 'chain_register_trg()', 'chain_gate_trg()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  -- chain_outbox_drain is called directly by the app role (the System
  -- Admin chain-drain door and the daily automation_flows job, exactly
  -- as automation_outbox_drain in 99994); the door check inside it
  -- (signed automation job, chain intake, or System Admin) is the gate.
  FOREACH f IN ARRAY ARRAY[
    'admin_chain_settings_json()', 'admin_save_chain_settings(jsonb,text)',
    'admin_chain_replay(bigint,text)', 'chain_status_json(text,uuid)',
    'chain_outbox_drain(integer)'
  ] LOOP
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'meeting_handover_chain_applied', 'setting', 'automation.meeting_handover_chain',
        jsonb_build_object('migration', 999996, 'enabled', false, 'can_execute', false),
        'Migration 999996: meeting actions to tasks and handover chain over the one Outbox; OFF by default, human-confirmed only.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'meeting_handover_chain_applied');

-- ---------------------------------------------------------------------------
-- 8. Item 26 zero-loss fold from closed duplicate #3896: stale half-open
--    probe recovery for the one circuit-breaker engine. #3896 admitted a
--    fresh probe when a half-open probe had been in flight for 2 minutes;
--    the 99994/999991 counter model lost that, so a sender dying after
--    integration_circuit_allow and before integration_circuit_record locked
--    the breaker half-open until a manual admin reset. This restates only
--    integration_circuit_allow, byte-identical to the final 999991 text
--    apart from the stale-probe branch (999996 sorts after 999991 in
--    lexicographic migration order, so this definition is final; no free
--    4-6 digit number sorts after 999991). Proven probe successes are kept.
--    CREATE OR REPLACE preserves the function owner and ACL from 99994.
--    Additive, SAFE TO REPEAT.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.integration_circuit_allow(p_key text, p_cfg jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.integration_circuit_cfg(p_cfg); b public.integration_circuit_breakers%ROWTYPE;
  retry_after int;
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('integration_send', 'outbound_send', 'ext_verify', 'erp_sync', 'external_monitor')
     AND NOT public.app_actor_is_admin('admin.settings', 'edit')
     AND NOT public.app_actor_is_admin('admin.integrations', 'edit') THEN
    RAISE EXCEPTION 'permission denied: circuit doors run only as a signed send job or an integrations admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('allowed', true, 'state', 'disabled', 'retry_after_seconds', 0);
  END IF;
  INSERT INTO public.integration_circuit_breakers (circuit_key) VALUES (p_key)
  ON CONFLICT (circuit_key) DO NOTHING;
  SELECT * INTO b FROM public.integration_circuit_breakers WHERE circuit_key = p_key FOR UPDATE;
  IF b.state = 'closed' THEN
    RETURN jsonb_build_object('allowed', true, 'state', 'closed', 'retry_after_seconds', 0);
  ELSIF b.state = 'open' THEN
    retry_after := ceil(extract(epoch FROM (b.opened_at + make_interval(secs => (cfg ->> 'open_seconds')::int) - now())))::int;
    IF retry_after > 0 THEN
      RETURN jsonb_build_object('allowed', false, 'state', 'open', 'retry_after_seconds', retry_after);
    END IF;
    UPDATE public.integration_circuit_breakers
       SET state = 'half_open', half_open_probes = 1, half_open_successes = 0, updated_at = now()
     WHERE circuit_key = p_key;
    RETURN jsonb_build_object('allowed', true, 'state', 'half_open', 'retry_after_seconds', 0);
  ELSE
    IF b.half_open_probes >= (cfg ->> 'half_open_probes')::int THEN
      -- Stale probe batch (#3896 fold): probes were admitted but no outcome
      -- was recorded for 2 minutes, so the sender died between allow and
      -- record. Admit one fresh probe instead of locking half-open until a
      -- manual admin reset; proven probe successes are kept.
      IF b.updated_at <= now() - interval '2 minutes' THEN
        UPDATE public.integration_circuit_breakers
           SET half_open_probes = 1, updated_at = now()
         WHERE circuit_key = p_key;
        RETURN jsonb_build_object('allowed', true, 'state', 'half_open',
          'retry_after_seconds', 0, 'stale_probe_recovered', true);
      END IF;
      RETURN jsonb_build_object('allowed', false, 'state', 'half_open',
        'retry_after_seconds', (cfg ->> 'open_seconds')::int);
    END IF;
    UPDATE public.integration_circuit_breakers
       SET half_open_probes = half_open_probes + 1, updated_at = now()
     WHERE circuit_key = p_key;
    RETURN jsonb_build_object('allowed', true, 'state', 'half_open', 'retry_after_seconds', 0);
  END IF;
END $$;

-- AUTO batch1c 12841 appended body (same final definitions as 12841_warranty_ensure)
-- appended here so a fresh install in byte order ends with them;
-- 12841 is the guarded forward path on an upgraded database.
-- 12841_warranty_ensure: AUTO-10 one warranty door on carrier #4449.
-- warranty_ensure(p jsonb) is the single creator/linker of warranty_dlp
-- records: advisory lock per site+kind, search by handover_batch_id, then
-- as_built_record_id, then site+kind (current, non-voided), link missing
-- ids/dates without overwriting, else create one record. The chain
-- as_built_approved branch now calls it (it used to search only by
-- as_built_record_id, so a finalize-created warranty was duplicated);
-- the #4481 finalize path calls it through the 12842 trigger when this
-- carrier has landed. A partial unique index on site+kind for SiteDlp is
-- created only when no duplicates exist; with duplicates the lock still
-- serialises creators and the audit row names the duplicate count --
-- user data is never voided automatically.
-- Byte order runs 12841 before 999996 on a fresh install: guarded body,
-- same final doors appended to 999996.
-- Mirror: db/sql/12841_warranty_ensure.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.warranty_ensure(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d public.register_definitions%ROWTYPE;
  kind text := coalesce(nullif(btrim(p ->> 'warranty_kind'), ''), 'SiteDlp');
  site uuid := nullif(p ->> 'site_id', '')::uuid;
  r public.register_records%ROWTYPE;
  eid uuid; rid uuid; who uuid; created boolean := false;
  months int := least(greatest(coalesce((p ->> 'months')::int, 12), 1), 240);
  start_d date := coalesce(nullif(p ->> 'start_date', '')::date, public.cal_today());
BEGIN
  -- grant-gate: internal door; granted to the app role only so the
  -- finalize trigger and chain handlers (definer) and an admin retry can
  -- call it; it creates no record outside warranty_dlp.
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'warranty_dlp' AND is_active AND enabled;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('entity_id', NULL, 'created', false,
      'reason', 'register_unavailable', 'can_execute', false);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(
    'warranty-ensure:' || coalesce(site::text, 'global') || ':' || kind));
  SELECT * INTO r FROM public.register_records x
   WHERE x.register_key = 'warranty_dlp' AND x.state <> 'voided' AND x.is_current
     AND coalesce(x.data ->> 'warranty_kind', 'SiteDlp') = kind
     AND ((nullif(p ->> 'handover_batch_id', '') IS NOT NULL
           AND x.data ->> 'handover_batch_id' = p ->> 'handover_batch_id')
       OR (nullif(p ->> 'as_built_record_id', '') IS NOT NULL
           AND x.data ->> 'as_built_record_id' = p ->> 'as_built_record_id')
       OR (site IS NOT NULL AND x.site_id = site))
   ORDER BY (nullif(p ->> 'handover_batch_id', '') IS NOT NULL
             AND x.data ->> 'handover_batch_id' = p ->> 'handover_batch_id') DESC,
            (nullif(p ->> 'as_built_record_id', '') IS NOT NULL
             AND x.data ->> 'as_built_record_id' = p ->> 'as_built_record_id') DESC,
            x.created_at, x.entity_id
   LIMIT 1 FOR UPDATE;
  IF r.id IS NOT NULL THEN
    UPDATE public.register_records
       SET data = coalesce(data, '{}'::jsonb)
             || jsonb_build_object('warranty_kind', kind)
             || CASE WHEN coalesce(data ->> 'handover_batch_id', '') = ''
                          AND nullif(p ->> 'handover_batch_id', '') IS NOT NULL
                     THEN jsonb_build_object('handover_batch_id', p ->> 'handover_batch_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'as_built_record_id', '') = ''
                          AND nullif(p ->> 'as_built_record_id', '') IS NOT NULL
                     THEN jsonb_build_object('as_built_record_id', p ->> 'as_built_record_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'readiness_record_id', '') = ''
                          AND nullif(p ->> 'readiness_record_id', '') IS NOT NULL
                     THEN jsonb_build_object('readiness_record_id', p ->> 'readiness_record_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'start_date', '') = ''
                     THEN jsonb_build_object('start_date', start_d::text,
                            'start_basis', coalesce(nullif(p ->> 'start_basis', ''), 'PAC'),
                            'months', months,
                            'end_date', coalesce(nullif(p ->> 'end_date', ''),
                              (start_d + make_interval(months => months))::date::text))
                     ELSE '{}'::jsonb END,
           updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    RETURN jsonb_build_object('entity_id', r.entity_id, 'record_id', r.id,
      'created', false, 'linked', true, 'warranty_kind', kind,
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, site_id, region_id, is_global, is_current, state,
     current_level, levels_required, data, custom, created_by, approved_by,
     approved_at, level_opened_at, source)
  VALUES (eid, 'warranty_dlp', site, nullif(p ->> 'region_id', '')::int,
     site IS NULL, true,
     CASE WHEN p ->> 'state' = 'approved' THEN 'approved' ELSE 'entry' END,
     1, d.approval_levels,
     jsonb_build_object('warranty_kind', kind,
       'start_basis', coalesce(nullif(p ->> 'start_basis', ''), 'PAC'),
       'start_date', start_d::text, 'months', months,
       'end_date', coalesce(nullif(p ->> 'end_date', ''),
         (start_d + make_interval(months => months))::date::text),
       'claim_status', coalesce(nullif(p ->> 'claim_status', ''), 'None'),
       'handover_batch_id', nullif(p ->> 'handover_batch_id', ''),
       'as_built_record_id', nullif(p ->> 'as_built_record_id', ''),
       'readiness_record_id', nullif(p ->> 'readiness_record_id', ''),
       'remark', coalesce(p ->> 'remark', '')),
     jsonb_build_object('warranty_ensure', jsonb_build_object(
       'source', coalesce(p ->> 'source', 'warranty_ensure'),
       'generated_at', now())),
     who,
     CASE WHEN p ->> 'state' = 'approved' THEN who END,
     CASE WHEN p ->> 'state' = 'approved' THEN now() END,
     now(), 'automation')
  RETURNING id INTO rid;
  created := true;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, $3, false, false)'
      USING rid, who, CASE WHEN p ->> 'state' = 'approved' THEN 'approved' ELSE 'entry' END;
  END IF;
  IF to_regprocedure('public.reg_audit(text,uuid,jsonb,jsonb,text)') IS NOT NULL
     AND to_regprocedure('public.reg_snap(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_audit(''register_record_create'', $1, NULL, public.reg_snap($1), NULL)'
      USING rid;
  END IF;
  RETURN jsonb_build_object('entity_id', eid, 'record_id', rid,
    'created', created, 'linked', false, 'warranty_kind', kind,
    'can_execute', false);
END $$;

-- One SiteDlp warranty per site, enforced when the data already allows
-- it. Duplicates are reported, never voided by a migration.
DO $$ DECLARE dup int;
BEGIN
  SELECT count(*) INTO dup FROM (
    SELECT site_id FROM public.register_records
     WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
       AND site_id IS NOT NULL
       AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp'
     GROUP BY site_id HAVING count(*) > 1) x;
  IF dup = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS warranty_dlp_site_kind_uq
      ON public.register_records (site_id, coalesce(data ->> 'warranty_kind', 'SiteDlp'))
      WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
        AND site_id IS NOT NULL
        AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp';
  ELSE
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('warranty_ensure_duplicates', 'register_record', NULL,
      jsonb_build_object('duplicate_sites', dup, 'can_execute', false),
      'AUTO-10 (12841): SiteDlp duplicates exist; unique index skipped, advisory lock only until an admin dedupes.');
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.warranty_ensure(jsonb) OWNER TO sham_definer';
  END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION public.warranty_ensure(jsonb) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.warranty_ensure(jsonb) TO sham_app';
  END IF;
END $$;

-- Chain branch replacement (extracted 999996 body, warranty branch only
-- changed to the one door).
CREATE OR REPLACE FUNCTION public.chain_handover_step(p_event text, p_subject jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.chain_settings(); hc jsonb := cfg -> 'handover_chain';
  src public.register_records%ROWTYPE; child uuid; existing uuid; start_d date;
  reasons text[] := ARRAY[]::text[]; months int;
  linked_handover uuid; readiness_id text; esc jsonb; wres jsonb;
BEGIN
  -- grant-gate: internal-only chain function; never granted to the app role, called only by the chain triggers/drain/admin doors above.
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (hc ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('status', 'skipped', 'skipped', 'handover_chain_off');
  END IF;
  SELECT * INTO src FROM public.register_records
   WHERE entity_id = (p_subject ->> 'record_id')::uuid AND is_current AND state <> 'voided'
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND OR src.site_id IS NULL THEN
    RETURN jsonb_build_object('status', 'done', 'skipped', 'source_missing');
  END IF;

  IF p_event = 'handover_approved' AND src.register_key = 'readiness_handover' THEN
    IF NOT (hc ->> 'generate_as_built_on_handover_approved')::boolean THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_as_built_off');
    END IF;
    IF src.state <> 'approved' THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'handover_not_approved');
    END IF;
    -- Handover gate (folded #4446): required dates, N/A reason, and no
    -- open critical NCR for the site. A failed gate generates nothing;
    -- it is audited + escalated with the reasons and the approval
    -- itself is never blocked.
    IF (hc ->> 'handover_requires_om_acceptance')::boolean
       AND coalesce(src.data ->> 'om_acceptance_date', '') = '' THEN
      reasons := reasons || ARRAY['om_acceptance_date_missing'];
    END IF;
    IF (hc ->> 'handover_requires_hoto')::boolean
       AND coalesce(src.data ->> 'hoto_package_actual_date', '') = '' THEN
      reasons := reasons || ARRAY['hoto_package_date_missing'];
    END IF;
    IF lower(coalesce(src.data ->> 'om_checklist', '')) = 'n/a'
       AND btrim(coalesce(src.data ->> 'na_reason', '')) = '' THEN
      reasons := reasons || ARRAY['om_na_reason_missing'];
    END IF;
    IF coalesce((hc ->> 'block_on_open_critical_ncr')::boolean, true)
       AND EXISTS (SELECT 1 FROM public.register_records q
                    WHERE q.register_key = 'quality' AND q.record_type = 'ncr'
                      AND q.site_id = src.site_id AND q.state <> 'voided'
                      AND lower(coalesce(q.data ->> 'severity', '')) = 'critical'
                      AND lower(coalesce(q.data ->> 'ncr_status', 'open'))
                            NOT IN ('closed', 'verified', 'cancelled')
                      AND NOT EXISTS (SELECT 1 FROM public.register_records n
                                       WHERE n.entity_id = q.entity_id
                                         AND n.version_no > q.version_no)) THEN
      reasons := reasons || ARRAY['open_critical_ncr'];
    END IF;
    IF cardinality(reasons) > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('handover_chain_blocked', 'register_record', src.entity_id::text,
              jsonb_build_object('register_key', src.register_key,
                'site_id', src.site_id, 'reasons', to_jsonb(reasons),
                'can_execute', false),
              'Handover gate refused As-Built generation (migration 999996).');
      PERFORM public.chain_escalate('handover_chain', p_subject,
        'As-Built was not generated: the Handover gate refused (' ||
          array_to_string(reasons, ', ') || ').',
        ARRAY[src.created_by]);
      RETURN jsonb_build_object('status', 'blocked', 'blocked', 'handover_gate',
        'reasons', to_jsonb(reasons));
    END IF;
    SELECT r.entity_id INTO existing FROM public.register_records r
     WHERE r.register_key = 'as_built' AND r.site_id = src.site_id AND r.state <> 'voided'
       AND (r.data ->> 'readiness_record_id' = src.entity_id::text
            OR src.data ->> 'as_built_id' = r.entity_id::text)
     ORDER BY r.is_current DESC, r.version_no DESC, r.created_at, r.entity_id LIMIT 1;
    IF existing IS NULL THEN
      -- Reuse/link the one-per-site As-Built record (folded #4446).
      SELECT r.entity_id INTO existing FROM public.register_records r
       WHERE r.register_key = 'as_built' AND r.site_id = src.site_id
         AND r.state <> 'voided' AND r.is_current
       ORDER BY r.created_at, r.entity_id LIMIT 1;
    END IF;
    IF existing IS NOT NULL THEN
      -- Provenance on the pre-existing path too: stamp the handover
      -- link when it is missing (never overwrite an existing link).
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb)
                    || jsonb_build_object('readiness_record_id', src.entity_id::text),
             updated_at = now()
       WHERE entity_id = existing AND is_current AND state <> 'voided'
         AND coalesce(data ->> 'readiness_record_id', '') = '';
    END IF;
    child := coalesce(existing, public.chain_ensure_record('as_built', src.site_id, src.region_id,
      jsonb_build_object('readiness_record_id', src.entity_id::text),
      'handover:' || src.entity_id::text || ':as_built', src.entity_id));
    PERFORM public.chain_link(src.entity_id, child, 'readiness_handover->as_built');
    RETURN jsonb_build_object('status', 'done', 'as_built_entity_id', child,
      'created', existing IS NULL);

  ELSIF p_event = 'as_built_approved' AND src.register_key = 'as_built' THEN
    IF NOT (hc ->> 'generate_warranty_on_as_built_approved')::boolean THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_warranty_off');
    END IF;
    IF src.state <> 'approved' THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'as_built_not_approved');
    END IF;
    IF (hc ->> 'require_handover_complete_before_warranty')::boolean
       AND NOT public.chain_handover_complete(src.site_id, hc) THEN
      esc := public.chain_escalate('handover_chain', p_subject,
        'Warranty/DLP was not opened: Readiness/Handover for this site is incomplete (approved record with O&M acceptance and HOTO dates is required by the chain settings).',
        ARRAY[src.created_by]);
      RETURN jsonb_build_object('status', 'blocked', 'blocked', 'handover_incomplete',
        'reason', esc ->> 'reason');
    END IF;
    existing := NULL; -- AUTO-10: warranty_ensure searches batch/as-built/site+kind
    -- Deterministic handover for start_date/provenance: the handover
    -- linked to this As-Built first, then the latest approved one.
    SELECT r.entity_id,
           coalesce(
             CASE WHEN coalesce(r.data ->> 'om_acceptance_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  THEN (r.data ->> 'om_acceptance_date')::date END,
             CASE WHEN coalesce(r.data ->> 'hoto_package_actual_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  THEN (r.data ->> 'hoto_package_actual_date')::date END)
      INTO linked_handover, start_d FROM public.register_records r
     WHERE r.register_key = 'readiness_handover' AND r.site_id = src.site_id
       AND r.is_current AND r.state = 'approved'
     ORDER BY (r.entity_id::text = coalesce(src.data ->> 'readiness_record_id', '')
               OR coalesce(r.data ->> 'as_built_id', '') = src.entity_id::text) DESC,
              r.approved_at DESC NULLS LAST, r.created_at, r.entity_id
     LIMIT 1;
    start_d := coalesce(start_d, src.approved_at::date, public.cal_today());
    readiness_id := coalesce(nullif(src.data ->> 'readiness_record_id', ''),
                             linked_handover::text);
    IF readiness_id IS NOT NULL THEN
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb)
                    || jsonb_build_object('readiness_record_id', readiness_id),
             updated_at = now()
       WHERE entity_id = src.entity_id AND is_current
         AND coalesce(data ->> 'readiness_record_id', '') = '';
    END IF;
    months := least(greatest(coalesce((hc ->> 'warranty_months')::int, 12), 1), 240);
    wres := public.warranty_ensure(jsonb_build_object(
      'site_id', src.site_id, 'region_id', src.region_id,
      'warranty_kind', 'SiteDlp',
      'as_built_record_id', src.entity_id::text,
      'readiness_record_id', readiness_id,
      'start_basis', hc ->> 'warranty_start_basis',
      'start_date', start_d::text, 'months', months,
      'end_date', (start_d + make_interval(months => months))::date::text,
      'claim_status', 'None', 'state', 'entry',
      'remark', 'Generated from the approved As-Built record (handover chain 999996).',
      'source', 'handover_chain'));
    child := (wres ->> 'entity_id')::uuid;
    PERFORM public.chain_link(src.entity_id, child, 'as_built->warranty_dlp');
    RETURN jsonb_build_object('status', 'done', 'warranty_entity_id', child,
      'created', coalesce((wres ->> 'created')::boolean, false));

  ELSIF p_event IN ('warranty_approved', 'dlp_closed') AND src.register_key = 'warranty_dlp' THEN
    IF p_event = 'warranty_approved'
       AND NOT (hc ->> 'generate_lessons_on_warranty_approved')::boolean
       AND NOT coalesce((hc ->> 'lessons_mandatory')::boolean, true) THEN
      -- Mandatory lessons (folded #4446): while lessons_mandatory is on,
      -- generate_lessons_on_warranty_approved=false cannot switch the
      -- draft off.
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_lessons_off');
    END IF;
    IF p_event = 'dlp_closed'
       AND NOT (hc ->> 'generate_lessons_on_dlp_close')::boolean THEN
      RETURN jsonb_build_object('status', 'skipped', 'skipped', 'generate_lessons_on_close_off');
    END IF;
    SELECT r.entity_id INTO existing FROM public.register_records r
     WHERE r.register_key = 'lessons_learned' AND r.site_id = src.site_id AND r.state <> 'voided'
       AND r.data ->> 'warranty_record_id' = src.entity_id::text
     ORDER BY r.is_current DESC, r.version_no DESC, r.created_at, r.entity_id LIMIT 1;
    -- Provenance: warranty link first, then the As-Built link, then
    -- the site handover (linked to that As-Built first, latest
    -- approved next) when the warranty carries no readiness link.
    readiness_id := nullif(src.data ->> 'readiness_record_id', '');
    IF readiness_id IS NULL AND coalesce(src.data ->> 'as_built_record_id', '') <> '' THEN
      SELECT nullif(r.data ->> 'readiness_record_id', '') INTO readiness_id
        FROM public.register_records r
       WHERE r.entity_id::text = src.data ->> 'as_built_record_id'
         AND r.register_key = 'as_built' AND r.state <> 'voided'
       ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1;
    END IF;
    IF readiness_id IS NULL THEN
      SELECT r.entity_id::text INTO readiness_id FROM public.register_records r
       WHERE r.register_key = 'readiness_handover' AND r.site_id = src.site_id
         AND r.is_current AND r.state = 'approved'
       ORDER BY (coalesce(r.data ->> 'as_built_id', '')
                   = coalesce(src.data ->> 'as_built_record_id', '')) DESC,
                r.approved_at DESC NULLS LAST, r.created_at, r.entity_id
       LIMIT 1;
    END IF;
    IF readiness_id IS NOT NULL THEN
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb)
                    || jsonb_build_object('readiness_record_id', readiness_id),
             updated_at = now()
       WHERE entity_id = src.entity_id AND is_current
         AND coalesce(data ->> 'readiness_record_id', '') = '';
    END IF;
    IF existing IS NOT NULL THEN
      UPDATE public.register_records
         SET data = jsonb_build_object('warranty_record_id', src.entity_id::text,
                      'readiness_record_id', readiness_id)
                    || coalesce(data, '{}'::jsonb),
             updated_at = now()
       WHERE entity_id = existing AND is_current AND state <> 'voided';
    END IF;
    child := coalesce(existing, public.chain_ensure_record('lessons_learned', src.site_id, src.region_id,
      jsonb_build_object('lesson_date', public.cal_today()::text,
        'title', 'Lessons from handover, as-built and warranty/DLP',
        'category', 'Quality',
        'source', 'handover_chain',
        'description', 'Mandatory lessons draft generated when the Warranty/DLP record was approved; complete what happened, the lesson and the recommendation before approval.',
        'lesson', 'To be completed by the lesson owner.',
        'warranty_record_id', src.entity_id::text,
        'readiness_record_id', readiness_id),
      'warranty:' || src.entity_id::text || ':lessons_learned', src.entity_id));
    PERFORM public.chain_link(src.entity_id, child, 'warranty_dlp->lessons_learned');
    RETURN jsonb_build_object('status', 'done', 'lessons_entity_id', child,
      'created', existing IS NULL);
  END IF;
  RETURN jsonb_build_object('status', 'done', 'skipped', 'unknown_step');
END $$;

-- T2 12893 appended body (same final definitions as 12893_warranty_index;
-- 12893 is the guarded forward path on an upgraded database).
-- 12893_warranty_index: AUTO-10 tail closure on carrier #4449 (index retry).
-- Byte order runs 12893 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (the carrier source migration carries the same final doors
-- appended). Mirror: db/sql/12893_warranty_index.sql (byte-identical).
DO $t12893$ BEGIN
  IF to_regclass('public.register_records') IS NULL OR to_regclass('public.register_definitions') IS NULL THEN RETURN; END IF;
  EXECUTE $t12893body$
SELECT set_config('app.region_ids', '*', true);

-- AUTO-10: the one-SiteDlp-per-site unique index is retried by the
-- warranty door itself. 12841 created it only when no duplicates
-- existed at migration time; after an admin dedupes, the next
-- warranty_ensure call creates it -- no second migration, no manual
-- DDL. While duplicates remain it reports and changes nothing; user
-- data is never voided automatically.
CREATE OR REPLACE FUNCTION public.warranty_dlp_index_ensure() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE dup int;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname = 'warranty_dlp_site_kind_uq'
                AND c.relkind = 'i') THEN
    RETURN jsonb_build_object('index', 'present', 'can_execute', false);
  END IF;
  SELECT count(*) INTO dup FROM (
    SELECT site_id FROM public.register_records
     WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
       AND site_id IS NOT NULL
       AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp'
     GROUP BY site_id HAVING count(*) > 1) x;
  IF dup > 0 THEN
    RETURN jsonb_build_object('index', 'skipped_duplicates',
      'duplicate_sites', dup, 'can_execute', false);
  END IF;
  CREATE UNIQUE INDEX IF NOT EXISTS warranty_dlp_site_kind_uq
    ON public.register_records (site_id, coalesce(data ->> 'warranty_kind', 'SiteDlp'))
    WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
      AND site_id IS NOT NULL
      AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp';
  RETURN jsonb_build_object('index', 'created', 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.warranty_ensure(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d public.register_definitions%ROWTYPE;
  kind text := coalesce(nullif(btrim(p ->> 'warranty_kind'), ''), 'SiteDlp');
  site uuid := nullif(p ->> 'site_id', '')::uuid;
  r public.register_records%ROWTYPE;
  eid uuid; rid uuid; who uuid; created boolean := false;
  months int := least(greatest(coalesce((p ->> 'months')::int, 12), 1), 240);
  start_d date := coalesce(nullif(p ->> 'start_date', '')::date, public.cal_today());
BEGIN
  -- grant-gate: internal door; granted to the app role only so the
  -- finalize trigger and chain handlers (definer) and an admin retry can
  -- call it; it creates no record outside warranty_dlp.
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'warranty_dlp' AND is_active AND enabled;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('entity_id', NULL, 'created', false,
      'reason', 'register_unavailable', 'can_execute', false);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(
    'warranty-ensure:' || coalesce(site::text, 'global') || ':' || kind));
  SELECT * INTO r FROM public.register_records x
   WHERE x.register_key = 'warranty_dlp' AND x.state <> 'voided' AND x.is_current
     AND coalesce(x.data ->> 'warranty_kind', 'SiteDlp') = kind
     AND ((nullif(p ->> 'handover_batch_id', '') IS NOT NULL
           AND x.data ->> 'handover_batch_id' = p ->> 'handover_batch_id')
       OR (nullif(p ->> 'as_built_record_id', '') IS NOT NULL
           AND x.data ->> 'as_built_record_id' = p ->> 'as_built_record_id')
       OR (site IS NOT NULL AND x.site_id = site))
   ORDER BY (nullif(p ->> 'handover_batch_id', '') IS NOT NULL
             AND x.data ->> 'handover_batch_id' = p ->> 'handover_batch_id') DESC,
            (nullif(p ->> 'as_built_record_id', '') IS NOT NULL
             AND x.data ->> 'as_built_record_id' = p ->> 'as_built_record_id') DESC,
            x.created_at, x.entity_id
   LIMIT 1 FOR UPDATE;
  IF r.id IS NOT NULL THEN
    UPDATE public.register_records
       SET data = coalesce(data, '{}'::jsonb)
             || jsonb_build_object('warranty_kind', kind)
             || CASE WHEN coalesce(data ->> 'handover_batch_id', '') = ''
                          AND nullif(p ->> 'handover_batch_id', '') IS NOT NULL
                     THEN jsonb_build_object('handover_batch_id', p ->> 'handover_batch_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'as_built_record_id', '') = ''
                          AND nullif(p ->> 'as_built_record_id', '') IS NOT NULL
                     THEN jsonb_build_object('as_built_record_id', p ->> 'as_built_record_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'readiness_record_id', '') = ''
                          AND nullif(p ->> 'readiness_record_id', '') IS NOT NULL
                     THEN jsonb_build_object('readiness_record_id', p ->> 'readiness_record_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'start_date', '') = ''
                     THEN jsonb_build_object('start_date', start_d::text,
                            'start_basis', coalesce(nullif(p ->> 'start_basis', ''), 'PAC'),
                            'months', months,
                            'end_date', coalesce(nullif(p ->> 'end_date', ''),
                              (start_d + make_interval(months => months))::date::text))
                     ELSE '{}'::jsonb END,
           updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    PERFORM public.warranty_dlp_index_ensure();
    RETURN jsonb_build_object('entity_id', r.entity_id, 'record_id', r.id,
      'created', false, 'linked', true, 'warranty_kind', kind,
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, site_id, region_id, is_global, is_current, state,
     current_level, levels_required, data, custom, created_by, approved_by,
     approved_at, level_opened_at, source)
  VALUES (eid, 'warranty_dlp', site, nullif(p ->> 'region_id', '')::int,
     site IS NULL, true,
     CASE WHEN p ->> 'state' = 'approved' THEN 'approved' ELSE 'entry' END,
     1, d.approval_levels,
     jsonb_build_object('warranty_kind', kind,
       'start_basis', coalesce(nullif(p ->> 'start_basis', ''), 'PAC'),
       'start_date', start_d::text, 'months', months,
       'end_date', coalesce(nullif(p ->> 'end_date', ''),
         (start_d + make_interval(months => months))::date::text),
       'claim_status', coalesce(nullif(p ->> 'claim_status', ''), 'None'),
       'handover_batch_id', nullif(p ->> 'handover_batch_id', ''),
       'as_built_record_id', nullif(p ->> 'as_built_record_id', ''),
       'readiness_record_id', nullif(p ->> 'readiness_record_id', ''),
       'remark', coalesce(p ->> 'remark', '')),
     jsonb_build_object('warranty_ensure', jsonb_build_object(
       'source', coalesce(p ->> 'source', 'warranty_ensure'),
       'generated_at', now())),
     who,
     CASE WHEN p ->> 'state' = 'approved' THEN who END,
     CASE WHEN p ->> 'state' = 'approved' THEN now() END,
     now(), 'automation')
  RETURNING id INTO rid;
  created := true;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, $3, false, false)'
      USING rid, who, CASE WHEN p ->> 'state' = 'approved' THEN 'approved' ELSE 'entry' END;
  END IF;
  IF to_regprocedure('public.reg_audit(text,uuid,jsonb,jsonb,text)') IS NOT NULL
     AND to_regprocedure('public.reg_snap(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_audit(''register_record_create'', $1, NULL, public.reg_snap($1), NULL)'
      USING rid;
  END IF;
  PERFORM public.warranty_dlp_index_ensure();
  RETURN jsonb_build_object('entity_id', eid, 'record_id', rid,
    'created', created, 'linked', false, 'warranty_kind', kind,
    'can_execute', false);
END $$;

SELECT public.warranty_dlp_index_ensure();

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['warranty_ensure(jsonb)',
      'warranty_dlp_index_ensure()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

$t12893body$;
END $t12893$;
