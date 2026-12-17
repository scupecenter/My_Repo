# GRANT-TEMPLATE: one standard block for the EXECUTE rights of definer functions
Status: built in this PR. Documentation, one report tool and a test. No migration, no table, no grant or permission changed, no CI step added.

## Why
Many migrations repeat the same few lines by hand (alter the owner, revoke from PUBLIC, grant EXECUTE). Some write the loop, some write single lines, some forget the revoke. PostgreSQL gives EXECUTE to PUBLIC on every new function, so a SECURITY DEFINER function that was not revoked can be called by any role that can connect. This PR fixes the shape once and adds a way to see where it is missing.

## The template (copy it into a migration that creates definer functions)
```sql
DO $$
DECLARE f text;
BEGIN
  -- every function of this migration, name(argument types); internal helpers are listed here too and are not granted to sham_app below
  FOREACH f IN ARRAY ARRAY['my_door(text,integer)', 'my_helper(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    -- the doors only: what the API calls. A helper that only other definer functions call gets no grant here.
    GRANT EXECUTE ON FUNCTION my_door(text, integer) TO sham_app;
  END IF;
END $$;
```

## Rules (least privilege)
1. Every SECURITY DEFINER function has `SET search_path = pg_catalog, public, pg_temp`, an explicit owner (`sham_definer`, or the identity or reset owner where that is the pattern) and `REVOKE ALL ... FROM PUBLIC`.
2. `sham_app` gets EXECUTE only on the doors the API calls. Internal helpers get none.
3. Never `GRANT EXECUTE ... TO PUBLIC` on a function that reads or writes data. Two exist today and are listed by the tool (`data_reset_deleting`, `system_user_id`); each needs a reason, not a silent change.
4. Idempotent: running the block twice changes nothing.
5. A new table follows the same idea: row security on, and the application role gets rights only through the doors (see 1406 and 1380).

## The report tool
`node tools/check-grants.mjs` (report mode, exit 0) lists the SECURITY DEFINER functions with no `REVOKE ... FROM PUBLIC` seen in the migrations (single statement or the loop above) and every `GRANT EXECUTE ... TO PUBLIC`. `--json` prints it as data; `--strict` exits 1 when anything is listed, for a later CI step (not wired here: the CI file is a security setting and is left alone).
It is a static reading of the migration text. Migration 0003 sets `ALTER DEFAULT PRIVILEGES FOR ROLE sham_identity_owner, sham_definer REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC`, so a listed function may already be closed in a real database. The list is the set to confirm there (`SELECT proname FROM pg_proc WHERE prosecdef AND has_function_privilege('public', oid, 'EXECUTE')`), not proof of exposure. On main at the time of writing (2026-12-03) it listed 429 of 1799 definer functions and the two PUBLIC grants; the counts move with main and are not restated here.

## Not covered
- No existing migration is edited. Closing the listed functions is a separate step that needs the database query above first, then one migration using this template.
- No CI step, no change to roles, grants, the RLS allowlist or permission keys.

## Rollout
Docs and a read-only script. Rollback: delete them.
