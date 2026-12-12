-- External integrations (migration 4296): ext_setting_for(kind) returns the configuration and the encrypted secret of one integration. Proof in the database: a signed-in
-- person with the integration write right, or the signed job context ext_verify (the public SCIM and webhook checks, no person). Everyone else is refused.
-- ADMIN: the System Admin. ALICE: CW Team Lead in Tripoli, no settings right. Every case is rolled back.

-- @case EXT-01
-- @title No context at all: ext_setting_for is refused
-- @category ext-setting
-- @expect error 42501 signed job
SELECT ext_setting_for('scim');
-- @end

-- @case EXT-02
-- @title A signed job context with another name is refused
-- @category ext-setting
-- @expect error 42501 signed job
\ctx JOB job=audit_integrity_check
SELECT ext_setting_for('scim');
-- @end

-- @case EXT-03
-- @title A person with no integration write right is refused
-- @category ext-setting
-- @actor ALICE
-- @region 1
-- @expect error 42501|P0001
SELECT ext_setting_for('scim');
-- @end

-- @case EXT-04
-- @title The signed job ext_verify reads the setting (positive control)
-- @category ext-setting
-- @expect output ok
\ctx JOB job=ext_verify
SELECT CASE WHEN ext_setting_for('scim') ->> 'kind' = 'scim' THEN 'ok' ELSE 'no' END;
-- @end

-- @case EXT-05
-- @title The System Admin reads the setting (positive control)
-- @category ext-setting
-- @actor ADMIN
-- @region *
-- @expect output ok
SELECT CASE WHEN ext_setting_for('esign') ->> 'kind' = 'esign' THEN 'ok' ELSE 'no' END;
-- @end

-- @case EXT-06
-- @title The secret column is not readable directly: ext_integration_settings has no pmis_app read
-- @category ext-setting
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
SELECT secret_enc FROM ext_integration_settings;
-- @end

-- @case EXT-07
-- @title ext_setting_for: SECURITY DEFINER, owner pmis_definer, search_path fixed, PUBLIC revoked, EXECUTE for pmis_app
-- @category ext-setting
-- @expect output ok
SELECT CASE WHEN NOT p.prosecdef THEN 'not definer' WHEN pg_get_userbyid(p.proowner) <> 'pmis_definer' THEN 'owner'
            WHEN NOT (coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=pg_catalog, public, pg_temp']) THEN 'search_path'
            WHEN has_function_privilege('public', p.oid, 'EXECUTE') THEN 'public'
            WHEN NOT has_function_privilege('pmis_app', p.oid, 'EXECUTE') THEN 'door' ELSE 'ok' END
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'ext_setting_for';
-- @end
