-- 1000_site_linked_target_state (LH-3): site_linked_records() also returns the state of each linked target record, so the Linked records view can show it.
-- Read only and additive: one more key on each link object. Which rows are returned and who sees them do not change (the same filters stay). Patched in
-- place and idempotent (never a whole redefinition). Voided targets are never listed (that filter is unchanged), so the states that occur are the workflow states.
DO $$
DECLARE def text; marker text := '''label'', coalesce(public.register_link_label(t, lf), left(t.entity_id::text, 8))';
BEGIN
  def := pg_get_functiondef('public.site_linked_records(uuid)'::regprocedure);
  IF position('''state'', t.state' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'site_linked_records() has no link label to patch'; END IF;
    EXECUTE replace(def, marker, '''state'', t.state, ' || marker);
  END IF;
END $$;
