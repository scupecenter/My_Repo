-- 1021_payment_terms (S5): payment terms on the Procurement record, used for the due date of its invoices.
--   * a new optional number field `payment_terms_days` on the Procurement register (days from the invoice's received date, or invoice date when not received);
--   * the invoice trigger (invoice_links_rules(), patched in place and idempotent, never redefined) fills `due_date` when it is empty and the invoice names an
--     order that has terms. It fills on a new invoice, or when the invoice had no due date before. A typed due date is never replaced, and a due date cleared
--     later stays cleared. The field stays editable.
-- Additive: one field, one patched trigger text. No table, no permission change, nothing deleted.
-- Mirror: db/sql/1021_payment_terms.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('procurement', 'payment_terms_days', 'Payment terms (days)', 'مدة الدفع (أيام)', 'number', false, false, false, NULL, false, 'Order', 65)
ON CONFLICT (register_key, code) DO NOTHING;

DO $$
DECLARE def text; marker text := E'\n  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', errs)); END IF;';
        blk text;
BEGIN
  def := pg_get_functiondef('public.invoice_links_rules()'::regprocedure);
  IF position('payment_terms_days' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'invoice_links_rules() has no end to extend'; END IF;
    blk := $b$
  DECLARE pt_ord public.register_records%ROWTYPE; pt_days integer; pt_from date;
  BEGIN
    IF coalesce(NEW.data ->> 'due_date', '') = '' AND (TG_OP = 'INSERT' OR coalesce(OLD.data ->> 'due_date', '') = '')
       AND coalesce(NEW.data ->> 'procurement_record_id', '') ~* uuid_re THEN
      SELECT * INTO pt_ord FROM public.fa_latest('procurement') x WHERE x.entity_id = (NEW.data ->> 'procurement_record_id')::uuid;
      IF FOUND AND coalesce(pt_ord.data ->> 'payment_terms_days', '') ~ '^[0-9]{1,4}$' THEN
        pt_days := (pt_ord.data ->> 'payment_terms_days')::integer;
        pt_from := CASE WHEN coalesce(NEW.data ->> 'received_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (NEW.data ->> 'received_date')::date
                        WHEN coalesce(NEW.data ->> 'invoice_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (NEW.data ->> 'invoice_date')::date END;
        IF pt_days > 0 AND pt_from IS NOT NULL THEN NEW.data := NEW.data || jsonb_build_object('due_date', to_char(pt_from + pt_days, 'YYYY-MM-DD')); END IF;
      END IF;
    END IF;
  END;$b$;
    EXECUTE replace(def, marker, blk || marker);
  END IF;
END $$;
