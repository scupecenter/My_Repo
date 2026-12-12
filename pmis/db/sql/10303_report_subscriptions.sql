-- 10303 (C1-12): self-subscribe to a scheduled report and unsubscribe from the mail.
--
-- A subscription links a user to a schedule (the report's schedule, kept in the
-- `master_export.schedules` setting) with a channel. The user subscribes from the
-- report page in one click; whoever loses the right to read the report is dropped
-- from its mail (the sender re-checks grants at send time; see the spec).
-- The unsubscribe link in the mail footer is a signed one-time token: only the
-- token hash is stored, it expires after `reports.unsubscribe_token_days`
-- (default 30), and using it marks it used.

CREATE TABLE IF NOT EXISTS report_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  -- the one schedule store: an export schedule (master_export.schedules), never a report-local schedule
  schedule_id uuid NOT NULL,
  channel text NOT NULL DEFAULT 'mail' CHECK (channel IN ('mail', 'in_app')),
  paused boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, schedule_id, channel)
);
CREATE INDEX IF NOT EXISTS report_subscriptions_schedule_idx ON report_subscriptions (schedule_id);
CREATE INDEX IF NOT EXISTS report_subscriptions_user_idx ON report_subscriptions (user_id);

CREATE TABLE IF NOT EXISTS report_unsubscribe_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES report_subscriptions (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  last_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_unsubscribe_tokens_sub_idx ON report_unsubscribe_tokens (subscription_id);

ALTER TABLE report_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_subscriptions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS report_subscriptions_read ON report_subscriptions;
CREATE POLICY report_subscriptions_read ON report_subscriptions FOR SELECT TO pmis_definer, pmis_app USING (true);
DROP POLICY IF EXISTS report_subscriptions_seed_write ON report_subscriptions;
CREATE POLICY report_subscriptions_seed_write ON report_subscriptions FOR ALL TO pmis_definer, pmis_app USING (app_is_seeding());
ALTER TABLE report_unsubscribe_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_unsubscribe_tokens FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS report_unsubscribe_tokens_read ON report_unsubscribe_tokens;
CREATE POLICY report_unsubscribe_tokens_read ON report_unsubscribe_tokens FOR SELECT TO pmis_definer, pmis_app USING (true);
DROP POLICY IF EXISTS report_unsubscribe_tokens_seed_write ON report_unsubscribe_tokens;
CREATE POLICY report_unsubscribe_tokens_seed_write ON report_unsubscribe_tokens FOR ALL TO pmis_definer, pmis_app USING (app_is_seeding());

GRANT SELECT, INSERT, UPDATE, DELETE ON report_subscriptions TO pmis_definer;
GRANT SELECT ON report_subscriptions TO pmis_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON report_unsubscribe_tokens TO pmis_definer;
GRANT SELECT ON report_unsubscribe_tokens TO pmis_app;

-- A subscription never changes its schedule or channel; only pause/resume is an update.
CREATE OR REPLACE FUNCTION report_subscriptions_no_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.user_id IS DISTINCT FROM NEW.user_id
     OR OLD.schedule_id IS DISTINCT FROM NEW.schedule_id
     OR OLD.channel IS DISTINCT FROM NEW.channel THEN
    RAISE EXCEPTION 'report_subscriptions are immutable except pause/resume';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS report_subscriptions_no_update ON report_subscriptions;
CREATE TRIGGER report_subscriptions_no_update
  BEFORE UPDATE ON report_subscriptions
  FOR EACH ROW EXECUTE FUNCTION report_subscriptions_no_update();

INSERT INTO settings (key, value, description) VALUES
  ('reports.self_subscribe_enabled', 'true'::jsonb, 'C1-12: a user may subscribe themself to a scheduled report from the report page.'),
  ('reports.unsubscribe_link_enabled', 'true'::jsonb, 'C1-12: every scheduled-report mail carries an unsubscribe link in its footer (on by default).'),
  ('reports.unsubscribe_footer_text_en', '"To stop receiving this report, use the link below."'::jsonb, 'C1-12: footer text above the unsubscribe link (English).'),
  ('reports.unsubscribe_footer_text_ar', '"لإيقاف استلام هذا التقرير، استخدم الرابط أدناه."'::jsonb, 'C1-12: footer text above the unsubscribe link (Arabic).'),
  ('reports.unsubscribe_token_days', '30'::jsonb, 'C1-12: days before an unsubscribe link expires (one-time use).')
ON CONFLICT (key) DO NOTHING;
