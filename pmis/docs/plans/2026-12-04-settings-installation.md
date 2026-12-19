# SET-PROP-6: Settings > Data > Installation (2026-12-04)

Stacked on gap F (#2442).

Built: a read only card in Settings > Data that shows what the installation is made of, for support and for a handover: the application version (`npm_package_version`, fallback `0.1.0`) and build label (the first of `BUILD_SHA`, `GIT_COMMIT`, `SOURCE_VERSION`, `COMMIT_SHA` that is set and matches a short-label pattern; null when none is set, since the repo has no build-label convention), the runtime (Node version, `NODE_ENV`, started at, uptime), the database server version and time zone, and the migration level (how many applied, the last one, the first and latest applied dates).

Migration 2794 adds one STABLE SECURITY DEFINER function `installation_info()` returning jsonb. It reads `_prisma_migrations` inside `EXCEPTION WHEN OTHERS` so the migration fields are null when the definer may not read it. Owner pmis_definer, REVOKE FROM PUBLIC, GRANT EXECUTE to pmis_app. No table, RLS, role, permission key or grant change.

API: `GET /settings/installation` needs `admin.settings` view, changes nothing, and returns no setting value, connection detail, path or secret.

Web: admin-only section `installation` in the Data tab after System values, rows keyed `inst-*`, QueryFallback loading state and an error card; EN and AR labels; the MSW handler mirrors the shape and the non-admin refusal.

Tests: web card test (rows for an admin, the refusal for a non-admin, `fmtUptime`); API pure tests (mirror, the function door). The API suite and tsc run in CI.

Rollback: drop the function; revert the section, route and contract lines.
