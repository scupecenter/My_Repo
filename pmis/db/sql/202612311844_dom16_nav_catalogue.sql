-- 202612311844_dom16_nav_catalogue (DOM-16): PMO reports, content
-- library and launch scenarios join the menu catalogue (web navItems
-- carries the entries; this lets a saved layout hold them).
-- Mirror: db/sql byte-identical.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.nav_item_catalogue (key, default_group, ord, added_in)
SELECT k, 'registers', (SELECT coalesce(max(ord), 0) FROM public.nav_item_catalogue) + n, '202612311844'
FROM unnest(ARRAY['pmo_reports', 'pmo_library', 'pmo_launch_scenarios']) WITH ORDINALITY AS t(k, n)
ON CONFLICT (key) DO NOTHING;
-- DOM-16 repair: catalogue is read-only for the app role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON public.nav_item_catalogue TO sham_app;
  END IF;
  REVOKE INSERT, UPDATE, DELETE ON public.nav_item_catalogue FROM PUBLIC;
END $$;
