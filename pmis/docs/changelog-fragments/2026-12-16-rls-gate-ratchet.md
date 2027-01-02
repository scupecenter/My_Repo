# RLS gate ratchet (isolated-test repair item 8)

The runtime RLS gate now fails on a stale `tools/rls-allowlist.txt` entry (table gained RLS or was
dropped), on an entry without a reason, and on any listed table that still carries a table-level
INSERT/UPDATE/DELETE/TRUNCATE grant to PUBLIC, sham_app or pmis_app. The stale `outbound_channels`
entry is removed: migration 4038 already enables and forces RLS with a definer-only policy on it.

The PUBLIC-execute gate also caught the notification catalogue wrapper created by 9970 (merged from
main after the gate was measured): the new SECURITY DEFINER `notif_catalogue()` was born
EXECUTE-able by PUBLIC. Migration 9972, which sorts after 9970, restores the catalogue's original
rights on the wrapper (definer-owned, PUBLIC revoked, EXECUTE only for the app and definer roles)
instead of allow-listing it.

The live portfolio figure now reconciles with the dashboard: `portfolio_rollup` was marked STABLE
while building the dashboard temp tables inside itself, so under its snapshot the aggregation saw no
item rows and returned null figures; and it averaged per-site percentages, which can never match the
dashboard headline. Migration 9972 makes it VOLATILE and pools the item counts across each project's
sites with the site-complexity coefficients, exactly as `dash_ps_rows` does, so the portfolio, its
region drill-down and the dashboard return the same live figure.
