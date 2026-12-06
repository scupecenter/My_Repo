-- 5162_dash_ops_thresholds (contract 0.15.2775): the L4 ops-card thresholds become dashboard settings.
-- Mirror: db/sql/5162_dash_ops_thresholds.sql (kept identical).
--
-- The L4 ops card (0.15.563) counted the open risks and issues idle for 30 days or more as stale and the approved invoices due
-- within 7 days as due soon; both numbers were constants of dashboard-ops.rules.ts (STALE_DAYS, DUE_SOON_DAYS). They are now keys of
-- the dashboard setting (migration 0108): ops_stale_days (a whole number from 1 to 365, default 30) and invoice_due_soon_days (a
-- whole number from 0 to 365, default 7). A save without them keeps the stored values, exactly as stale_idle_days (0113). The writer
-- keeps every rule of 0108 (admin.settings edit for all regions, reason, If-Match, one audit row with before and after values).
-- No table. No permission, role or grant change.
--
-- Both functions are patched by their stored text (as 1365 does), never replaced whole; owner and grants stay. Idempotent: an already
-- patched text is left alone. The migration raises when a text has not the expected shape.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The reader: the two keys with their defaults
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; new_def text; anchor text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_json()'::regprocedure);
  IF position('ops_stale_days' IN def) > 0 THEN RETURN; END IF;
  anchor := $a$    'stale_idle_days', coalesce((c ->> 'stale_idle_days')::int, 2),$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '5162_dash_ops_thresholds: dashboard_settings_json() text has not the expected shape';
  END IF;
  new_def := replace(def, anchor, anchor || E'\n    \'ops_stale_days\', coalesce((c ->> \'ops_stale_days\')::int, 30),\n    \'invoice_due_soon_days\', coalesce((c ->> \'invoice_due_soon_days\')::int, 7),');
  EXECUTE new_def;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The writer: known keys, validation, the stored value
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; new_def text; anchor text; blk text;
BEGIN
  def := pg_get_functiondef('public.admin_save_dashboard_settings(jsonb,text,integer)'::regprocedure);
  IF position('ops_stale_days' IN def) > 0 THEN RETURN; END IF;

  -- 2a. the two keys are known
  anchor := $a$k NOT IN ('targets', 'thresholds', 'tabs', 'stale_idle_days')$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '5162_dash_ops_thresholds: admin_save_dashboard_settings() key list has not the expected shape';
  END IF;
  def := replace(def, anchor, $a$k NOT IN ('targets', 'thresholds', 'tabs', 'stale_idle_days', 'ops_stale_days', 'invoice_due_soon_days')$a$);

  -- 2b. the working variables
  anchor := $a$  seen text[]; v int; cards text[]; idle jsonb;$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '5162_dash_ops_thresholds: admin_save_dashboard_settings() declarations have not the expected shape';
  END IF;
  def := replace(def, anchor, anchor || ' stale_o jsonb; soon_d jsonb;');

  -- 2c. validation and the kept-or-new values, next to stale_idle_days
  anchor := $a$  idle := coalesce(p_config -> 'stale_idle_days', to_jsonb(coalesce((cur ->> 'stale_idle_days')::int, 2)));$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '5162_dash_ops_thresholds: admin_save_dashboard_settings() stale_idle_days block has not the expected shape';
  END IF;
  blk := $blk$

  -- 5162: ops_stale_days, optional; when given, a whole number from 1 to 365. Absent = the stored value (default 30)
  IF p_config ? 'ops_stale_days' THEN
    IF jsonb_typeof(p_config -> 'ops_stale_days') <> 'number'
       OR (p_config ->> 'ops_stale_days')::numeric < 1 OR (p_config ->> 'ops_stale_days')::numeric > 365
       OR (p_config ->> 'ops_stale_days')::numeric <> trunc((p_config ->> 'ops_stale_days')::numeric) THEN
      errs := errs || public.reg_err_item('/ops_stale_days', 'invalid', 'A whole number from 1 to 365.');
    END IF;
  END IF;
  stale_o := coalesce(p_config -> 'ops_stale_days', to_jsonb(coalesce((cur ->> 'ops_stale_days')::int, 30)));

  -- 5162: invoice_due_soon_days, optional; when given, a whole number from 0 to 365. Absent = the stored value (default 7)
  IF p_config ? 'invoice_due_soon_days' THEN
    IF jsonb_typeof(p_config -> 'invoice_due_soon_days') <> 'number'
       OR (p_config ->> 'invoice_due_soon_days')::numeric < 0 OR (p_config ->> 'invoice_due_soon_days')::numeric > 365
       OR (p_config ->> 'invoice_due_soon_days')::numeric <> trunc((p_config ->> 'invoice_due_soon_days')::numeric) THEN
      errs := errs || public.reg_err_item('/invoice_due_soon_days', 'invalid', 'A whole number from 0 to 365.');
    END IF;
  END IF;
  soon_d := coalesce(p_config -> 'invoice_due_soon_days', to_jsonb(coalesce((cur ->> 'invoice_due_soon_days')::int, 7)));$blk$;
  def := replace(def, anchor, anchor || blk);

  -- 2d. the stored value carries the two keys
  anchor := $a$'tabs', p_config -> 'tabs', 'stale_idle_days', idle, 'version', v + 1),$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '5162_dash_ops_thresholds: admin_save_dashboard_settings() stored value has not the expected shape';
  END IF;
  def := replace(def, anchor, $a$'tabs', p_config -> 'tabs', 'stale_idle_days', idle, 'ops_stale_days', stale_o, 'invoice_due_soon_days', soon_d, 'version', v + 1),$a$);

  EXECUTE def;
END $$;
