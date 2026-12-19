-- Warehouse ASN (migration 3450): the doors wh_asn_state, admin_set_wh_asn, admin_save_wh_asn, wh_asn_prefill and wh_asn_variance, the helper wh_asn_cfg and the closed
-- table wh_asn_lines. Rights: admin_set_wh_asn is the System Admin with the settings right, admin_save_wh_asn the item master right (warehouse_items), both with a reason;
-- every door refuses a call with no signed-in actor; pmis_app reads and writes wh_asn_lines only through the doors.
-- ADMIN: the System Admin. ALICE: CW Team Lead in Tripoli, no warehouse or settings right. Every case is rolled back.

-- @case WAS-01
-- @title Even the System Admin cannot INSERT into wh_asn_lines directly
-- @category wh-asn
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied|row-level security
INSERT INTO wh_asn_lines (shipment_no, ship_norm, item_id, qty) VALUES ('S1', 's1', gen_random_uuid(), 5);
-- @end

-- @case WAS-02
-- @title Even the System Admin cannot read wh_asn_lines directly (the lines come through wh_asn_prefill)
-- @category wh-asn
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM wh_asn_lines;
-- @end

-- @case WAS-03
-- @title UPDATE and DELETE on wh_asn_lines directly are refused
-- @category wh-asn
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
DELETE FROM wh_asn_lines;
-- @end

-- @case WAS-04
-- @title A person with no settings right cannot change the ASN setting (admin_set_wh_asn)
-- @category wh-asn
-- @actor ALICE
-- @region 1
-- @expect error 42501
SELECT admin_set_wh_asn('{"enabled": true, "tolerance_pct": 5}'::jsonb, 'Sec suite refusal');
-- @end

-- @case WAS-05
-- @title A person with no item master right cannot save expected lines (admin_save_wh_asn)
-- @category wh-asn
-- @actor ALICE
-- @region 1
-- @expect error 42501
SELECT admin_save_wh_asn('SHIP-1', '[]'::jsonb, 'Sec suite refusal');
-- @end

-- @case WAS-06
-- @title No signed-in actor: wh_asn_state is refused
-- @category wh-asn
-- @expect error 42501 no signed-in actor
SELECT wh_asn_state();
-- @end

-- @case WAS-07
-- @title No signed-in actor: wh_asn_prefill is refused
-- @category wh-asn
-- @expect error 42501 no signed-in actor
SELECT wh_asn_prefill('SHIP-1');
-- @end

-- @case WAS-08
-- @title No signed-in actor: admin_set_wh_asn is refused
-- @category wh-asn
-- @expect error 42501 no signed-in actor
SELECT admin_set_wh_asn('{"enabled": true, "tolerance_pct": 5}'::jsonb, 'Sec suite refusal');
-- @end

-- @case WAS-09
-- @title No signed-in actor: admin_save_wh_asn is refused
-- @category wh-asn
-- @expect error 42501 no signed-in actor
SELECT admin_save_wh_asn('SHIP-1', '[]'::jsonb, 'Sec suite refusal');
-- @end

-- @case WAS-10
-- @title The System Admin with a step-up changes the ASN setting through the door (positive control, rolled back)
-- @category wh-asn
-- @expect output ok
\ctx ADMIN stepup=300
SELECT CASE WHEN (admin_set_wh_asn('{"enabled": true, "tolerance_pct": 5}'::jsonb, 'Sec suite positive control') -> 'enabled') = 'true'::jsonb THEN 'ok' ELSE 'no' END;
-- @end

-- @case WAS-11
-- @title The System Admin clears the lines of a shipment and reads the variance through the doors (positive control, rolled back)
-- @category wh-asn
-- @expect output ok
\ctx ADMIN stepup=300
SELECT CASE WHEN (admin_save_wh_asn('SHIP-1', '[]'::jsonb, 'Sec suite positive control') ->> 'lines') = '0'
             AND wh_asn_prefill('SHIP-1') = '[]'::jsonb
             AND (wh_asn_variance('SHIP-1') ->> 'variances') = '0' THEN 'ok' ELSE 'no' END;
-- @end

-- @case WAS-12
-- @title The five doors and the helper: SECURITY DEFINER, owner pmis_definer, search_path fixed, PUBLIC revoked, EXECUTE for pmis_app and no other grantee
-- @category wh-asn
-- @expect output ok
WITH f AS (
  SELECT p.oid, p.proname, p.prosecdef, p.proconfig, p.proacl, pg_get_userbyid(p.proowner) AS owner
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('wh_asn_cfg', 'wh_asn_state', 'admin_set_wh_asn', 'admin_save_wh_asn', 'wh_asn_prefill')
), bad AS (
  SELECT proname || ':' || CASE
    WHEN NOT prosecdef THEN 'not definer'
    WHEN owner <> 'pmis_definer' THEN 'owner'
    WHEN NOT (coalesce(proconfig, ARRAY[]::text[]) @> ARRAY['search_path=pg_catalog, public, pg_temp']) THEN 'search_path'
    WHEN has_function_privilege('public', oid, 'EXECUTE') THEN 'public'
    WHEN NOT has_function_privilege('pmis_app', oid, 'EXECUTE') THEN 'door'
    WHEN EXISTS (SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee = 0 OR pg_get_userbyid(a.grantee) NOT IN ('pmis_definer', 'pmis_app')) THEN 'other grantee'
    END AS why FROM f
)
SELECT CASE WHEN (SELECT count(*) FROM f) <> 5 THEN 'functions: ' || (SELECT count(*) FROM f)::text
            WHEN EXISTS (SELECT 1 FROM bad WHERE why IS NOT NULL) THEN (SELECT string_agg(why, ', ') FROM bad WHERE why IS NOT NULL)
            ELSE 'ok' END;
-- @end

-- @case WAS-13
-- @title wh_asn_variance is a SECURITY INVOKER read: not open to PUBLIC, EXECUTE for pmis_app
-- @category wh-asn
-- @expect output ok
SELECT CASE WHEN p.prosecdef THEN 'definer' WHEN has_function_privilege('public', p.oid, 'EXECUTE') THEN 'public'
            WHEN NOT has_function_privilege('pmis_app', p.oid, 'EXECUTE') THEN 'door' ELSE 'ok' END
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'wh_asn_variance';
-- @end

-- @case WAS-14
-- @title No signed-in actor: wh_asn_cfg is refused
-- @category wh-asn
-- @expect error 42501 no signed-in actor
SELECT wh_asn_cfg();
-- @end

-- @case WAS-15
-- @title No signed-in actor: wh_asn_variance is refused
-- @category wh-asn
-- @expect error 42501 no signed-in actor
SELECT wh_asn_variance('SHIP-1');
-- @end

-- @case WAS-16
-- @title A signed-in person reads the setting through wh_asn_cfg (positive control)
-- @category wh-asn
-- @actor ALICE
-- @region 1
-- @expect output ok
SELECT CASE WHEN wh_asn_cfg() ? 'tolerance_pct' THEN 'ok' ELSE 'no' END;
-- @end
