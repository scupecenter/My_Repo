-- 0847_photo_checkpoint_blocking: a photo document type's blocks_send minimum also counts in the submit check of the task (N-100).
--   The type's photo_rules (min_count, shot_types, ...) already inform: the slot shows how many photos are missing and nothing is blocked (D6), and the send step
--   already refuses a task below the minimum when the type carries photo_rules.blocks_send (0.15.875, the one switch, set in Settings > Documents > Document types).
--   This migration extends the same switch to the submit check itself: when blocks_send is true and the type is mandatory, a slot whose current image files are
--   fewer than min_count also counts as missing in the list of slots a task needs before it can be submitted (wf_missing_slots), so the existing "documents missing"
--   refusal, its message and the historical-load waiver apply unchanged. Off for every existing type, so nothing changes until an admin turns the switch on.
--   No table, no permission change. The stored text of wf_missing_slots(uuid) and hw_missing_codes(uuid) is patched IN PLACE and idempotently (never rebuilt from
--   an old base). One new internal read-only function, doc_photo_block_unmet(uuid).
-- Mirror: db/sql/847_photo_checkpoint_blocking.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- True when the slot's type switches on blocks_send and the slot has fewer current, not superseded, not withdrawn image files than min_count.
CREATE OR REPLACE FUNCTION public.doc_photo_block_unmet(p_slot uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (SELECT (pr ->> 'blocks_send') = 'true' AND (pr ->> 'min_count') ~ '^[1-9][0-9]{0,5}$'
            AND (SELECT count(*) FROM public.document_files f
                 WHERE f.slot_id = s.id AND f.is_current AND f.superseded_by IS NULL AND f.withdrawn_at IS NULL
                   AND lower(coalesce(f.mime_type, '')) LIKE 'image/%') < (pr ->> 'min_count')::int
     FROM public.document_slots s
       JOIN public.document_types dt ON dt.id = s.doc_type_id
       LEFT JOIN public.document_type_versions v ON v.id = s.doc_type_version_id
       CROSS JOIN LATERAL (SELECT coalesce(v.spec -> 'photo_rules', dt.photo_rules::jsonb) AS pr) x
     WHERE s.id = p_slot AND jsonb_typeof(pr) = 'object'),
    false)
$$;
ALTER FUNCTION public.doc_photo_block_unmet(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.doc_photo_block_unmet(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.doc_photo_block_unmet(uuid) TO pmis_definer;

DO $$
DECLARE
  def text;
  marker text := 'WHERE s.task_id = p_task AND s.status::text IN (''missing'', ''rejected'') AND coalesce(v.is_mandatory, dt.is_mandatory)';
  added text := 'WHERE s.task_id = p_task AND (s.status::text IN (''missing'', ''rejected'') OR public.doc_photo_block_unmet(s.id)) AND coalesce(v.is_mandatory, dt.is_mandatory)';
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.wf_missing_slots(uuid)', 'public.hw_missing_codes(uuid)'] LOOP
    def := pg_get_functiondef(f::regprocedure);
    IF position('doc_photo_block_unmet' IN def) = 0 THEN
      IF position(marker IN def) = 0 THEN RAISE EXCEPTION '% has no slot branch to patch', f; END IF;
      EXECUTE replace(def, marker, added);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('photo_checkpoint_blocking_applied', 'workflow', NULL,
        jsonb_build_object('photo_rules', 'the existing blocks_send switch (0.15.875, default off); wf_missing_slots and hw_missing_codes count a slot below its photo minimum as missing when it is set'),
        'Photo checkpoints that block the submit of a task, off by default (migration 0847, contract 0.15.847).');
