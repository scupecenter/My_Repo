-- 999841_marketplace_release_compatible_reasons (FT-32 PART 2): the compatibility check of a marketplace release
-- returns its reasons as a list, for every release.
-- Mirror: db/sql/999841_marketplace_release_compatible_reasons.sql (kept byte-identical).
--
-- The body is the one of 9401 with one correction: each reason is appended to the text[] list with
-- array_append. Appending a bare text value with || made PostgreSQL read the text as an array literal,
-- so the check raised an error whenever a reason existed (for example a release whose scan has not
-- passed) and the releases list could not be read at all. A release with no reason was unaffected.
-- No table, key, policy, grant or behaviour change beyond that: the same reasons, in the same order,
-- and enabling still requires an empty list.

CREATE OR REPLACE FUNCTION public.marketplace_release_compatible(p_release uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.marketplace_releases%ROWTYPE; cur int := public.contract_version_num(public.system_contract_version());
        lo int; hi int; reasons text[] := '{}'; d text; n int;
BEGIN
  SELECT * INTO r FROM public.marketplace_releases WHERE id = p_release;
  IF NOT FOUND THEN RETURN jsonb_build_object('compatible', false, 'reasons', to_jsonb(ARRAY['The release does not exist.'])); END IF;
  lo := public.contract_version_num(r.compat_min); hi := public.contract_version_num(r.compat_max);
  IF cur IS NULL AND (lo IS NOT NULL OR hi IS NOT NULL) THEN reasons := array_append(reasons, 'The system contract version is not recorded; the range is unverified.'); END IF;
  IF cur IS NOT NULL AND lo IS NOT NULL AND cur < lo THEN reasons := array_append(reasons, format('The system contract is below the minimum %s.', r.compat_min)); END IF;
  IF cur IS NOT NULL AND hi IS NOT NULL AND cur > hi THEN reasons := array_append(reasons, format('The system contract is above the maximum %s.', r.compat_max)); END IF;
  IF r.scan_status <> 'scan_pass' THEN reasons := array_append(reasons, 'The security scan of this release has not passed.'); END IF;
  IF r.scan_status = 'scan_pass' AND (r.fingerprint IS NULL OR r.scan_result IS NULL OR r.scanned_at IS NULL) THEN
    reasons := array_append(reasons, 'The security scan record has no evidence (fingerprint, result, date).');
  END IF;
  SELECT count(*) INTO n FROM public.marketplace_releases x WHERE x.enabled AND x.card_key = ANY (r.conflicts);
  IF n > 0 THEN reasons := array_append(reasons, 'A conflicting part has an enabled release.'); END IF;
  FOREACH d IN ARRAY r.depends_on LOOP
    IF NOT EXISTS (SELECT 1 FROM public.marketplace_releases x WHERE x.card_key = d AND x.enabled AND x.scan_status = 'scan_pass') THEN
      reasons := array_append(reasons, format('Dependency %s has no enabled, scanned release.', d));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('compatible', coalesce(array_length(reasons, 1), 0) = 0, 'reasons', to_jsonb(reasons));
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.marketplace_release_compatible(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.marketplace_release_compatible(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.marketplace_release_compatible(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.marketplace_release_compatible(uuid) TO pmis_app;
  END IF;
END $$;
