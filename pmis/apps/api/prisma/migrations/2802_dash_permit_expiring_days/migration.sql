-- 2802_dash_permit_expiring_days (contract 0.15.2802): the permits card "expiring" window is a dashboard setting.
-- Mirror: db/sql/2802_dash_permit_expiring_days.sql (kept identical).
--
-- The permits and HSE section of the ops card (0.15.200, item 3) counted an approved, dated permit whose validity ends within the
-- next 14 calendar days as expiring; the 14 was a constant of dashboard-ops.service.ts. It is now a key of the dashboard setting
-- (migration 0108, the pattern of 2775): permit_expiring_days (a whole number from 0 to 365, default 14 as before). A save without
-- it keeps the stored value, exactly as ops_stale_days (2775). The writer keeps every rule of 0108 (admin.settings edit for all
-- regions, reason, If-Match, one audit row with before and after values).
-- No table. No permission, role or grant change.
--
-- Both functions are patched by their stored text (as 2775 does), never replaced whole; owner and grants stay. Idempotent: an
-- already patched text is left alone. The migration raises when a text has not the expected shape.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The reader: the key with its default
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; new_def text; anchor text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_json()'::regprocedure);
  IF position('permit_expiring_days' IN def) > 0 THEN RETURN; END IF;
  anchor := $a$    'invoice_due_soon_days', coalesce((c ->> 'invoice_due_soon_days')::int, 7),$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '2802_dash_permit_expiring_days: dashboard_settings_json() text has not the expected shape';
  END IF;
  new_def := replace(def, anchor, anchor || E'\n    \'permit_expiring_days\', coalesce((c ->> \'permit_expiring_days\')::int, 14),');
  EXECUTE new_def;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The writer: known keys, validation, the stored value
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; anchor text; blk text;
BEGIN
  def := pg_get_functiondef('public.admin_save_dashboard_settings(jsonb,text,integer)'::regprocedure);
  IF position('permit_expiring_days' IN def) > 0 THEN RETURN; END IF;

  -- 2a. the key is known
  anchor := $a$k NOT IN ('targets', 'thresholds', 'tabs', 'stale_idle_days', 'ops_stale_days', 'invoice_due_soon_days')$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '2802_dash_permit_expiring_days: admin_save_dashboard_settings() key list has not the expected shape';
  END IF;
  def := replace(def, anchor, $a$k NOT IN ('targets', 'thresholds', 'tabs', 'stale_idle_days', 'ops_stale_days', 'invoice_due_soon_days', 'permit_expiring_days')$a$);

  -- 2b. the working variable
  anchor := $a$  seen text[]; v int; cards text[]; idle jsonb; stale_o jsonb; soon_d jsonb;$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '2802_dash_permit_expiring_days: admin_save_dashboard_settings() declarations have not the expected shape';
  END IF;
  def := replace(def, anchor, anchor || ' exp_d jsonb;');

  -- 2c. validation and the kept-or-new value, next to invoice_due_soon_days
  anchor := $a$  soon_d := coalesce(p_config -> 'invoice_due_soon_days', to_jsonb(coalesce((cur ->> 'invoice_due_soon_days')::int, 7)));$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '2802_dash_permit_expiring_days: admin_save_dashboard_settings() invoice_due_soon_days block has not the expected shape';
  END IF;
  blk := $blk$

  -- 2802: permit_expiring_days, optional; when given, a whole number from 0 to 365. Absent = the stored value (default 14)
  IF p_config ? 'permit_expiring_days' THEN
    IF jsonb_typeof(p_config -> 'permit_expiring_days') <> 'number'
       OR (p_config ->> 'permit_expiring_days')::numeric < 0 OR (p_config ->> 'permit_expiring_days')::numeric > 365
       OR (p_config ->> 'permit_expiring_days')::numeric <> trunc((p_config ->> 'permit_expiring_days')::numeric) THEN
      errs := errs || public.reg_err_item('/permit_expiring_days', 'invalid', 'A whole number from 0 to 365.');
    END IF;
  END IF;
  exp_d := coalesce(p_config -> 'permit_expiring_days', to_jsonb(coalesce((cur ->> 'permit_expiring_days')::int, 14)));$blk$;
  def := replace(def, anchor, anchor || blk);

  -- 2d. the stored value carries the key
  anchor := $a$'tabs', p_config -> 'tabs', 'stale_idle_days', idle, 'ops_stale_days', stale_o, 'invoice_due_soon_days', soon_d, 'version', v + 1),$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '2802_dash_permit_expiring_days: admin_save_dashboard_settings() stored value has not the expected shape';
  END IF;
  def := replace(def, anchor, $a$'tabs', p_config -> 'tabs', 'stale_idle_days', idle, 'ops_stale_days', stale_o, 'invoice_due_soon_days', soon_d, 'permit_expiring_days', exp_d, 'version', v + 1),$a$);

  EXECUTE def;
END $$;
