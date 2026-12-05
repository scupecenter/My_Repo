-- 4278_f4_source_approval_refire: F4 — stored copies go stale when the linked record changes; re-fire on source approval.
-- Mirror: db/sql/4278_f4_source_approval_refire.sql (kept byte-identical).
--
-- F4 (deep-review-52-execute-list, area-4 triggers): the write-time copy triggers rebuild derived values only when the TARGET
-- record is saved in entry (wh_order_rules 0181, reg_hlc_link_pr 0063, issue_quality_order_rules 0195, dismantle_order_rules
-- 0063). When the Procurement order the target links to is approved again (a new version with another pr_no / contractor), the
-- warehouse pr_no / po_wo_no / order_contractor, the optical-fiber pr_no, and the issue / quality / dismantle contractor copied
-- earlier stay stale until the target is re-saved — while the read-time derive (0363) already shows the fresh value.
-- Fix: an AFTER UPDATE OF state trigger on register_records. When a Procurement record becomes approved, every current record
-- of the five copying registers (warehouse, hlc, issues, quality, dismantle) still in entry whose declared link field names
-- that order is re-saved in place (data = data). The re-save runs the target's own BEFORE trigger, which rebuilds the copies
-- from the order now in force — the copy logic stays in exactly one place, this migration adds no copy of it. Only entry
-- records are touched (an approved or locked record is history and is never rewritten); records linked to another order are
-- untouched. The link fields are resolved from register_links at run time, not hard-coded.
-- Safety: the source approval must never fail because one linked record cannot be rebuilt (a cancelled order, a region the
-- approver cannot see, a cross-site dismantle link): a cancelled order refires nothing at all, and each target is re-saved
-- behind its own savepoint — a failure skips that target only and writes one audit row (link_refire_skipped).
-- No table, no column, no grant and no permission is changed. Additive and idempotent.

CREATE OR REPLACE FUNCTION reg_source_approval_refire() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  src public.register_records%ROWTYPE;
  tgt record;
BEGIN
  IF NOT NEW.is_current OR NEW.state <> 'approved' OR OLD.state = 'approved' THEN RETURN NEW; END IF;
  SELECT * INTO src FROM public.register_records s
    WHERE s.register_key = 'procurement' AND s.entity_id = NEW.entity_id AND s.is_current AND s.state = 'approved';
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF public.proc_order_cancelled(src.data ->> 'order_status') THEN RETURN NEW; END IF;
  FOR tgt IN
    SELECT DISTINCT t.id, t.site_id, t.region_id FROM public.register_records t
      JOIN public.register_links k ON k.register_key = t.register_key AND k.is_active AND k.target_register = 'procurement'
      WHERE t.register_key IN ('warehouse', 'hlc', 'issues', 'quality', 'dismantle')
        AND t.is_current AND t.state = 'entry' AND t.id <> src.id
        AND (t.data ->> k.field_code = src.entity_id::text OR t.data ->> k.field_code = src.id::text)
  LOOP
    BEGIN
      -- re-save in place: the target's own BEFORE trigger rebuilds the stored copies from the order now in force
      UPDATE public.register_records SET data = data WHERE id = tgt.id;
    EXCEPTION WHEN OTHERS THEN
      -- one linked record that cannot be rebuilt must never fail the approval of the order
      BEGIN
        IF public.app_actor() IS NOT NULL THEN
          PERFORM public.log_audit_write('link_refire_skipped', 'register_record', tgt.id::text,
            NULL, jsonb_build_object('source_record', src.id::text, 'error', left(coalesce(SQLERRM, ''), 200)),
            'Stored copy not re-fired when the linked Procurement order was approved', tgt.site_id, tgt.region_id);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END;
  END LOOP;
  RETURN NEW;
END $$;
ALTER FUNCTION reg_source_approval_refire() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION reg_source_approval_refire() FROM PUBLIC;

DROP TRIGGER IF EXISTS zz_reg_source_refire ON register_records;
CREATE TRIGGER zz_reg_source_refire AFTER UPDATE OF state ON register_records FOR EACH ROW
  WHEN (NEW.register_key = 'procurement' AND NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved')
  EXECUTE FUNCTION reg_source_approval_refire();
