-- 202701021247_signed_qr_labels: trust item 19 — signed minimal QR labels, one register for every family
-- (register records, warehouse items/serials, library forms, field/site-sign, assets, documents).
-- Issuing supersedes the previous active label of the same family+reference; revoking keeps the row.
-- Identical in the three family carriers (#1600, #3725, #2506) so any merge order lands the same
-- register once; every statement is idempotent. Mirror: db/sql/202701021247_signed_qr_labels.sql.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS qr_signed_labels (
  jti           uuid PRIMARY KEY,
  family        text NOT NULL CHECK (family IN ('register_record','warehouse_item','warehouse_serial','library_form','site_sign','asset','document')),
  ref_id        text NOT NULL CHECK (char_length(ref_id) BETWEEN 1 AND 200),
  code          text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 120),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','superseded','expired')),
  kid           text NOT NULL CHECK (char_length(kid) BETWEEN 1 AND 64),
  issued_by     uuid REFERENCES users (id),
  issued_at     timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz,
  revoked_at    timestamptz,
  revoked_by    uuid REFERENCES users (id),
  revoke_reason text CHECK (revoke_reason IS NULL OR char_length(revoke_reason) <= 500),
  superseded_by uuid REFERENCES qr_signed_labels (jti),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE qr_signed_labels IS 'Trust item 19: signed minimal QR labels per family; scan shows status and last update, revoked/superseded never read as active.';
CREATE INDEX IF NOT EXISTS qr_signed_labels_family_ref_idx ON qr_signed_labels (family, ref_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS qr_signed_labels_status_idx ON qr_signed_labels (status, updated_at DESC);
ALTER TABLE qr_signed_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE qr_signed_labels FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON qr_signed_labels;
CREATE POLICY rls_select ON qr_signed_labels FOR SELECT TO sham_app, pmis_app
  USING (true);
DROP POLICY IF EXISTS rls_seed_write ON qr_signed_labels;
CREATE POLICY rls_seed_write ON qr_signed_labels FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION qr_signed_labels_supersede() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.arc19_caller_check('qr_signed_labels_supersede');
  UPDATE public.qr_signed_labels
     SET status = 'superseded', superseded_by = NEW.jti, updated_at = now()
   WHERE family = NEW.family AND ref_id = NEW.ref_id AND status = 'active' AND jti <> NEW.jti;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS qr_signed_labels_supersede_trg ON qr_signed_labels;
CREATE TRIGGER qr_signed_labels_supersede_trg AFTER INSERT ON qr_signed_labels
  FOR EACH ROW EXECUTE FUNCTION qr_signed_labels_supersede();

CREATE OR REPLACE FUNCTION qr_signed_labels_touch() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS qr_signed_labels_touch_trg ON qr_signed_labels;
CREATE TRIGGER qr_signed_labels_touch_trg BEFORE UPDATE ON qr_signed_labels
  FOR EACH ROW EXECUTE FUNCTION qr_signed_labels_touch();

INSERT INTO settings (key, value, description, updated_at)
VALUES ('qr_labels.trust',
  '{"enabled": true, "revoked_kids": [], "families": {"register_record": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "warehouse_item": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "warehouse_serial": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "library_form": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "site_sign": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "asset": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "document": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}}}'::jsonb,
  'Signed QR labels (trust item 19): per-family enable, label lifetime days (0 = no expiry), public verify, signed-scan requirement, revoked signing key ids.',
  now())
ON CONFLICT (key) DO NOTHING;

-- ARC-03: notification type as a cat_enum_item row (notif_catalogue reads the catalogue; converted in 202701021247_signed_qr_labels).
INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
VALUES ('notif_catalogue', 'qr_label_revoked', jsonb_build_object('ord', 119, 'code', 'qr_label_revoked', 'category', 'trust', 'label_en', 'Signed QR label revoked', 'label_ar', 'أُلغي ملصق QR موقّع', 'kind', 'qr_label_revoked', 'recipients', to_jsonb(ARRAY['holder']::text[]), 'admins_only', false, 'mandatory', true, 'immediate', true, 'email', false), 119, '202701021247_signed_qr_labels')
ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs, ord = EXCLUDED.ord;

DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE ON public.qr_signed_labels TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public.qr_signed_labels TO sham_app;
  END IF;
END $$;
