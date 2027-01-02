-- 202701021458_report_issue_seal: trust item 15 — an issued report is sealed: snapshot + numbers + issue
-- time frozen under a digest and signature, with a verify link; revoking shows on the verify door.
-- Mirror: db/sql/202701021458_report_issue_seal.sql (kept identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS report_seals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id   uuid REFERENCES report_deliveries (id) ON DELETE SET NULL,
  report_key    text NOT NULL CHECK (report_key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  snapshot      jsonb NOT NULL DEFAULT '{}'::jsonb,
  numbers       jsonb NOT NULL DEFAULT '{}'::jsonb,
  digest        text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  kid           text NOT NULL CHECK (char_length(kid) BETWEEN 1 AND 64),
  signature     text NOT NULL CHECK (char_length(signature) BETWEEN 16 AND 200),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','superseded','expired')),
  issued_by     uuid REFERENCES users (id),
  issued_at     timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz,
  revoked_at    timestamptz,
  revoked_by    uuid REFERENCES users (id),
  revoke_reason text CHECK (revoke_reason IS NULL OR char_length(revoke_reason) <= 500),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE report_seals IS 'Trust item 15: seal of an issued report — frozen snapshot, numbers, issue time, digest, signature, verify status.';
CREATE INDEX IF NOT EXISTS report_seals_delivery_idx ON report_seals (delivery_id);
CREATE INDEX IF NOT EXISTS report_seals_report_idx ON report_seals (report_key, issued_at DESC);
ALTER TABLE report_seals ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_seals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON report_seals;
CREATE POLICY rls_select ON report_seals FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON report_seals;
CREATE POLICY rls_seed_write ON report_seals FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION report_seals_touch() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS report_seals_touch_trg ON report_seals;
CREATE TRIGGER report_seals_touch_trg BEFORE UPDATE ON report_seals
  FOR EACH ROW EXECUTE FUNCTION report_seals_touch();

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.seal',
  '{"enabled": true, "required": false, "public_verify": false, "ttl_days": 0, "per_report": {}, "revoked_kids": []}'::jsonb,
  'Issued-report seal (trust item 15): enable/require/public-verify/lifetime globally and per report key; revoked signing key ids refuse.',
  now())
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('report_seal_revoked' IN def) = 0 AND position(') AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)' IN def) > 0 THEN
    def := replace(def, ') AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)',
      ',
    (115, ''report_seal_revoked'', ''reports'', ''Issued report seal revoked'', ''أُلغي ختم تقرير صادر'', ''report_seal_revoked'', ARRAY[''holder''], false, true, true, false)
  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)');
    EXECUTE def;
  END IF;
END $$;

DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE ON public.report_seals TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public.report_seals TO sham_app;
  END IF;
END $$;
