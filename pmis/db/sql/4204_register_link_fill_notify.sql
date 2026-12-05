-- 4204_register_link_fill_notify (contract 0.15.4204): GAP-6, the approval-fill notifies the owner of the filled record.
-- Mirror: db/sql/4204_register_link_fill_notify.sql (kept byte-identical).
--
-- What was missing (registers best-practice review 2026-12-05, §4.5, GAP-6, LOW): when a record gets its final approval, the trigger
-- zz_reg_link_fills (0772) copies a field into the empty field of the linked record and writes an audit row — but nobody is told. The
-- owner of the filled record (its creator; the record is still in `entry`) gets no in-app notification that a value arrived. The value
-- chain was complete; the human notice was missing.
--
-- This migration redefines reg_link_fills_apply() in place (CREATE OR REPLACE, same signature, same owner and grants): after each fill
-- it calls reg_notify() (018) for the filled record's creator, kind `register_link_fill`, linking to the filled record. The kind is
-- added to the contract's NotificationKind enum and to the API's KINDS set (notifications.service.ts), so the inbox lists it under its
-- own kind instead of falling back to `system`. One notification per filled record per approval (one per target field filled).
-- Nothing else changes: the fill rules, the guards (entry state, empty target, non-empty source) and the audit row are untouched.
-- Mail forwarding is not added: the mail-kinds catalogue is a separate opt-in the owner can add later.

CREATE OR REPLACE FUNCTION reg_link_fills_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k record; tid text; tgt record; sv jsonb; nd jsonb;
BEGIN
  IF NOT NEW.is_current OR NEW.state <> 'approved' OR OLD.state = 'approved' THEN RETURN NEW; END IF;
  FOR k IN SELECT f.link_field, f.source_field, f.target_field, l.target_register
             FROM public.register_link_fills f JOIN public.register_links l ON l.register_key = f.register_key AND l.field_code = f.link_field AND l.is_active
            WHERE f.register_key = NEW.register_key AND f.is_active ORDER BY f.sort_order, f.link_field, f.target_field LOOP
    sv := NEW.data -> k.source_field;
    tid := NEW.data ->> k.link_field;
    IF sv IS NULL OR sv = 'null'::jsonb OR coalesce(NEW.data ->> k.source_field, '') = '' OR tid IS NULL
       OR tid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN CONTINUE; END IF;
    FOR tgt IN SELECT t.id, t.data, t.created_by FROM public.register_records t
                WHERE t.register_key = k.target_register AND (t.entity_id = tid::uuid OR t.id = tid::uuid) AND t.is_current AND t.state = 'entry'
                  AND t.id <> NEW.id AND coalesce(t.data ->> k.target_field, '') = '' LOOP
      nd := tgt.data || jsonb_build_object(k.target_field, sv);
      UPDATE public.register_records SET data = nd WHERE id = tgt.id;
      IF public.app_actor() IS NOT NULL THEN
        PERFORM public.log_audit_write('register_link_fill', 'register_record', tgt.id::text, jsonb_build_object(k.target_field, tgt.data -> k.target_field),
                  jsonb_build_object(k.target_field, sv), 'filled from the approved record ' || NEW.id::text, NEW.site_id, NEW.region_id);
      END IF;
      -- GAP-6 (4204): tell the owner of the filled record that a value arrived. The audit above stays as it was; the notice is
      -- independent of it (it does not depend on app_actor()).
      IF tgt.created_by IS NOT NULL THEN
        PERFORM public.reg_notify(tgt.created_by, 'register_link_fill', 'A value was filled from an approved record',
          public.reg_label(tgt.id) || ': ' || k.target_field || ' was filled from the approved record ' || public.reg_label(NEW.id), tgt.id);
      END IF;
    END LOOP;
  END LOOP;
  RETURN NEW;
END $$;
ALTER FUNCTION reg_link_fills_apply() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION reg_link_fills_apply() FROM PUBLIC;
