## Row security for gate-passed events (P-M8)

### Security
- Row security (RLS) enabled on the `gate_passed_events` table: reading the stored gate-passed events is scoped to the site's region, with the same `app_region_read` rule adopted in the gates register (0851).
- Direct write permissions (INSERT/UPDATE/DELETE/TRUNCATE) revoked from the application role `pmis_app` in `app_grants.sql`; writing stays exclusively through the `gate_passed_scan` function (its owner is `pmis_definer`), and the reset path is unaffected.
