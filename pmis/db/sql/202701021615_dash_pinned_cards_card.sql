-- 202701021615_dash_pinned_cards_card (contract 0.15.1462): pin proposal item 6 of 2026-12-01 — pinned dashboard cards.
-- Mirror: apps/api/prisma/migrations/202701021615_dash_pinned_cards_card/migration.sql (kept identical).
--
-- Additive. The web gains a star on every dashboard card that pins it into the caller's own nav pins (a card.<code> key in the
-- profile's sidebar pins, the personal store of the site / view / settings pins — no table, grant, role, permission or audit change),
-- and the pinned cards strip on the dashboard home, ordered and unpinned there. This migration only adds the strip's card
-- `pinned_cards` to the dashboard card catalogue so it can be ordered and hidden per tab like every other card (the 0344 rule).
-- The card joins the catalogue by patching the stored function text (as 0302, 0524 and 0957 do), never by replacing the whole function.
-- Idempotent: nothing happens when the card is already there. It raises when the anchor is missing.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"pinned_cards"' IN def) = 0 THEN
    IF position('"code":"pinned_views"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the pinned_views card was not found'; END IF;
    def := replace(def, '{"code":"pinned_views","label_en":"Pinned views","label_ar":"العروض المثبتة"}',
      '{"code":"pinned_views","label_en":"Pinned views","label_ar":"العروض المثبتة"},' || chr(10) || '      {"code":"pinned_cards","label_en":"Pinned cards","label_ar":"البطاقات المثبتة"}');
    EXECUTE def;
  END IF;
END $$;
