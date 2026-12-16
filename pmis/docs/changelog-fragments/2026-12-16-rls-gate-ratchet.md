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
