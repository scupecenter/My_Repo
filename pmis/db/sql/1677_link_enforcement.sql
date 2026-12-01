-- 1677_link_enforcement (FINAL-R5, contract 0.15.1096): the one switch that turns the link checks on for every declared link.
-- Mirror: db/sql/1677_link_enforcement.sql (kept byte-identical).
--
-- The per-link flags enforce and same_site exist since D60 (0409) and are edited one by one in Settings > Register links (0713). This adds the one
-- audited action over the whole list, behind the same screen. OFF by default: every seeded link keeps both flags false and nothing changes until a
-- System Admin (or an all-regions delegate of settings) runs the action with a reason.
--   admin_enforce_all_links(mode, reason, version): mode 'enforce' sets enforce on every active link; 'same_site' sets same_site on every active link
--   whose target register is site-scoped; 'off' clears both flags on every link. Audited as link_enforcement_update with the mode and the number of
--   links changed; the version is the register_links rev sum of 0713, so If-Match and the existing screen work unchanged. Additive: one function, no
--   table, grant, role or permission change.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION admin_enforce_all_links(p_mode text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; after jsonb; n int;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_mode NOT IN ('off', 'same_site', 'enforce') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/mode', 'invalid', 'One of off, same_site, enforce.')));
  END IF;
  LOCK TABLE public.register_links IN SHARE ROW EXCLUSIVE MODE;
  before := public.register_link_catalogue();
  IF p_version IS NOT NULL AND p_version <> (before ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_mode = 'enforce' THEN
    UPDATE public.register_links SET enforce = true, rev = rev + 1 WHERE is_active AND NOT enforce;
  ELSIF p_mode = 'same_site' THEN
    UPDATE public.register_links k SET same_site = true, rev = rev + 1 WHERE k.is_active AND NOT k.same_site
      AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = k.target_register AND d.site_scoped);
  ELSE
    UPDATE public.register_links SET enforce = false, same_site = false, rev = rev + 1 WHERE enforce OR same_site;
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  after := public.register_link_catalogue();
  PERFORM public.log_audit_write('link_enforcement_update', 'setting', 'links.enforcement', jsonb_build_object('mode', p_mode), jsonb_build_object('links_changed', n), btrim(p_reason));
  RETURN after;
END $$;

DO $$
BEGIN
  ALTER FUNCTION admin_enforce_all_links(text, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_enforce_all_links(text, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_enforce_all_links(text, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_enforce_all_links(text, text, integer) TO pmis_app;
  END IF;
END $$;
