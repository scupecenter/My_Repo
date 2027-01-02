-- 202701021237_user_site_no_caps: the system is not limited by a number of
-- users or sites (owner rule). No 100 users, no 1000 sites, and no limit that
-- removes features or settings: the largest number of users and sites works.
-- Mirror: db/sql/202701021237_user_site_no_caps.sql (byte-identical).
--
-- WHAT THIS CHANGES. Every remaining per-operation cap on how many users or
-- sites one call may name is removed from the final SQL definitions, patched
-- in place from pg_get_functiondef() (never rebuilt from an old copy, so
-- later patches to the same doors stay). A patch whose cap text is already
-- gone is skipped; a cap that survives its patch raises.
--   1. presence_of: any number of users (was 200, 8072/8078).
--   2. wh_site_need_lines_batch: any number of sites (was 1000, 8079).
--   3. msg_mentions: every named participant is kept (was LIMIT 20, 8078).
--   4. idm_group_create: any number of members (was 500, 0143).
--   5. sv_set_audience: any audience size (was 100 per kind, 0117).
--   6. admin_set_bi_feed: any number of owner accounts (was 20, 1821).
--   7. export_schedule_save / pmo_report_schedule_save: any number of
--      recipients (was 20, 0896/9649).
--   8. admin_set_ai_write_config: any number of pilot users (was 200, 9661).
--   9. pmo_settings_digest_save / pmo_settings_digest_send: any number of
--      recipients and unsubscribed users (was 200, 99973).
--  10. pmo_exports bulk_max_sites: 0 = no limit and the default is no limit
--      (was default 50, setting capped at 200, 9630/99975). The setting
--      stays adjustable in Settings; a stored seed default of 50 becomes 0,
--      an admin-chosen positive value stays until the admin changes it.
--  11. ops.limits prefill.max_sites: 0 = no limit and the default is no
--      limit (was default 5000, catalogue 100..50000, 0402/0563). The
--      setting stays adjustable in Settings > Security > Limits; a stored
--      old default of 5000 becomes 0.
-- Decisions: page sizes stay (every page is reachable, no row is hidden);
-- rate limits, sign-in lockout, file byte sizes and top-N rankings stay.
-- The signed licence seat_limit stays: empty means no limit, and it is an
-- optional commercial licence feature, not a system cap (9961). No table,
-- grant, role or permission change; CREATE OR REPLACE keeps owner and ACL.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  patches text[][] := ARRAY[
    ARRAY['public.presence_of(uuid[])', 'presence reads at most 200 users',
      $q$  IF coalesce(array_length(p_users, 1), 0) > 200 THEN
    RAISE EXCEPTION 'presence reads at most 200 users' USING ERRCODE = 'invalid_parameter_value'; END IF;
$q$, ''],
    ARRAY['public.wh_site_need_lines_batch(uuid[])', 'at most 1000 sites per call',
      $q$  IF cardinality(p_sites) > 1000 THEN RAISE EXCEPTION 'at most 1000 sites per call' USING ERRCODE = 'invalid_parameter_value'; END IF;
$q$, ''],
    ARRAY['public.msg_mentions(uuid,uuid[])', 'ORDER BY u.id LIMIT 20',
      'ORDER BY u.id LIMIT 20', 'ORDER BY u.id'],
    ARRAY['public.idm_group_create(text,text,uuid[],text)', 'At most 500 members.',
      $q$  IF cardinality(coalesce(p_members, ARRAY[]::uuid[])) > 500 THEN errs := errs || jsonb_build_object('path', '/member_ids', 'code', 'invalid', 'message', 'At most 500 members.'); END IF;
$q$, ''],
    ARRAY['public.sv_set_audience(uuid,jsonb)', 'jsonb_array_length(p_aud -> k) > 100',
      'jsonb_array_length(p_aud -> k) > 100', 'false'],
    ARRAY['public.admin_set_bi_feed(boolean,integer,integer,uuid[],text,integer)', 'At most 20 owner accounts.',
      $q$  IF cardinality(ids) > 20 THEN PERFORM public.wfe_err1('/owner_ids', 'invalid', 'At most 20 owner accounts.'); END IF;
$q$, ''],
    ARRAY['public.export_schedule_save(jsonb)', 'jsonb_array_length(p_item -> ''recipients'') > 20',
      $q$IF jsonb_typeof(p_item -> 'recipients') <> 'array' OR jsonb_array_length(p_item -> 'recipients') > 20 THEN$q$,
      $q$IF jsonb_typeof(p_item -> 'recipients') <> 'array' THEN$q$],
    ARRAY['public.pmo_report_schedule_save(jsonb)', 'jsonb_array_length(spec -> ''recipients'') > 20',
      $q$IF jsonb_typeof(spec -> 'recipients') <> 'array' OR jsonb_array_length(spec -> 'recipients') > 20 THEN$q$,
      $q$IF jsonb_typeof(spec -> 'recipients') <> 'array' THEN$q$],
    ARRAY['public.admin_set_ai_write_config(jsonb,text,integer)', 'pilot_users'') > 200',
      $q$jsonb_array_length(p_body -> 'scopes' -> sc -> 'pilot_users') > 200$q$, 'false'],
    ARRAY['public.pmo_settings_digest_save(jsonb,text,integer)', 'jsonb_array_length(p_value -> ''recipients'') > 200',
      $q$jsonb_array_length(p_value -> 'recipients') > 200$q$, 'false'],
    ARRAY['public.pmo_settings_digest_save(jsonb,text,integer)', 'jsonb_array_length(p_value -> ''unsubscribed'') > 200',
      $q$jsonb_array_length(p_value -> 'unsubscribed') > 200$q$, 'false'],
    ARRAY['public.pmo_settings_digest_send(uuid[],text,text,text,text)', 'cardinality(p_recipients), 0) > 200',
      $q$     OR coalesce(cardinality(p_recipients), 0) > 200 THEN$q$, ' THEN'],
    ARRAY['public.pmo_export_settings_json()', 'BETWEEN 1 AND 200',
      $q$'bulk_max_sites', CASE WHEN (s.value ->> 'bulk_max_sites') ~ '^[0-9]+$' AND (s.value ->> 'bulk_max_sites')::int BETWEEN 1 AND 200 THEN (s.value ->> 'bulk_max_sites')::int ELSE 50 END$q$,
      $q$'bulk_max_sites', CASE WHEN (s.value ->> 'bulk_max_sites') ~ '^[0-9]+$' THEN (s.value ->> 'bulk_max_sites')::int ELSE 0 END$q$],
    ARRAY['public.admin_save_pmo_export_settings(text,text,integer,integer,boolean,boolean,text,integer,boolean,text,boolean)', 'p_bulk_max_sites > 200',
      'IF p_bulk_max_sites IS NULL OR p_bulk_max_sites < 1 OR p_bulk_max_sites > 200 THEN',
      'IF p_bulk_max_sites IS NULL OR p_bulk_max_sites < 0 THEN'],
    ARRAY['public.admin_save_pmo_export_settings(text,text,integer,integer,boolean,boolean,text,integer,boolean,text,boolean)', '1 to 200.',
      $q$'/bulk_max_sites', 'invalid', '1 to 200.'$q$,
      $q$'/bulk_max_sites', 'invalid', '0 (no limit) or a positive number.'$q$],
    ARRAY['public.admin_save_pmo_export_settings(text,text,integer,integer,boolean,boolean,text,integer,boolean,text,boolean)', '"bulk_max_sites": 50',
      '"bulk_max_sites": 50', '"bulk_max_sites": 0'],
    ARRAY['public.export_schedule_save(jsonb)', 'At most 20 recipients.',
      'At most 20 recipients.', 'Recipients are a list of report readers.'],
    ARRAY['public.pmo_report_schedule_save(jsonb)', 'recipients is a list of at most 20 report readers.',
      'recipients is a list of at most 20 report readers.', 'recipients is a list of report readers.'],
    ARRAY['public.pmo_settings_digest_send(uuid[],text,text,text,text)', 'at most 200 recipients',
      'A channel, a title and at most 200 recipients.', 'A channel and a title.']
  ];
  i int; fn text; d text; mk text; o text; n text;
BEGIN
  FOR i IN 1 .. array_length(patches, 1) LOOP
    fn := patches[i][1]; mk := patches[i][2]; o := patches[i][3]; n := patches[i][4];
    IF to_regprocedure(fn) IS NULL THEN RAISE EXCEPTION 'user_site_no_caps: % does not exist', fn; END IF;
    d := pg_get_functiondef(to_regprocedure(fn));
    IF position(o IN d) > 0 THEN
      d := replace(d, o, n);
      IF position(mk IN d) > 0 THEN
        RAISE EXCEPTION 'user_site_no_caps: the cap of % was not removed', fn;
      END IF;
      EXECUTE d;
    ELSIF position(mk IN d) > 0 THEN
      RAISE EXCEPTION 'user_site_no_caps: the text of % changed, patch not applied', fn;
    END IF;
  END LOOP;
END $$;

-- Since 202612282201 the ops-limits catalogue is read from cat_ops_limit,
-- so prefill.max_sites is opened in the catalogue row itself (columns and
-- attrs together), not by patching the reader function text.
UPDATE public.cat_ops_limit
SET default_value = 0, min = 0, max = 2147483647,
    attrs = jsonb_set(jsonb_set(jsonb_set(coalesce(attrs, '{}'::jsonb),
      '{default}', '0'::jsonb), '{min}', '0'::jsonb), '{max}', '2147483647'::jsonb)
WHERE key = 'prefill.max_sites';

DO $$
DECLARE e jsonb;
BEGIN
  SELECT x INTO e FROM jsonb_array_elements(public.ops_limits_catalogue()) x
  WHERE x ->> 'key' = 'prefill.max_sites';
  IF e IS NULL OR (e ->> 'default')::int <> 0 OR (e ->> 'min')::int <> 0 THEN
    RAISE EXCEPTION 'user_site_no_caps: prefill.max_sites catalogue entry is not 0 = no limit by default';
  END IF;
END $$;

-- The pmo_exports seed default (50) becomes no limit; an admin-chosen
-- positive value stays adjustable in Settings. The registry default is
-- opened first and merged under the stored value, so a stored row seeded
-- before the PDF-activation fields existed (99975) still carries every
-- required key when the central settings guard validates the update.
UPDATE public.settings_registry
SET default_value = jsonb_set(coalesce(default_value, '{}'::jsonb), '{bulk_max_sites}', '0'::jsonb),
    description = 'The PMO export rules (migrations 9630/99975): default format, PDF orientation, per-site row cap, bulk site limit (0 = no limit, the default), cover page, mail on bulk completion, and the PDF engine activation (enabled, admin-entered Chromium path, sandbox switch; test and clear from the same screen).',
    updated_at = now()
WHERE key = 'pmo_exports';

UPDATE public.settings s
SET value = coalesce(r.default_value, '{}'::jsonb) || s.value
            || '{"bulk_max_sites": 0}'::jsonb,
    updated_at = now()
FROM public.settings_registry r
WHERE r.key = 'pmo_exports' AND s.key = 'pmo_exports'
  AND coalesce(s.value ->> 'bulk_max_sites', '50') = '50';

-- A stored old prefill.max_sites default (5000) becomes no limit; any other
-- admin-chosen value stays adjustable in Settings > Security > Limits.
-- The registry default is merged under the stored value for the same
-- required-keys reason as pmo_exports above.
UPDATE public.settings s
SET value = coalesce(r.default_value, '{}'::jsonb) || s.value
            || '{"prefill.max_sites": 0}'::jsonb,
    updated_at = now()
FROM public.settings_registry r
WHERE r.key = 'ops.limits' AND s.key = 'ops.limits'
  AND s.value ->> 'prefill.max_sites' = '5000';

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('user_site_no_caps_applied', 'workflow', NULL,
        jsonb_build_object('migration', '202701021237',
          'removed', jsonb_build_array('presence_of 200 users', 'wh_site_need_lines_batch 1000 sites',
            'msg_mentions 20', 'idm_group_create 500 members', 'sv_set_audience 100',
            'admin_set_bi_feed 20 owners', 'report recipients 20', 'pilot_users 200',
            'digest recipients 200'),
          'settings', jsonb_build_object('pmo_exports.bulk_max_sites', '0 = no limit, default 0',
            'ops.limits prefill.max_sites', '0 = no limit, default 0')),
        'No cap on the number of users or sites (migration 202701021237).');
