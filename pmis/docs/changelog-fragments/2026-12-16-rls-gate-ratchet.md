# RLS gate ratchet (isolated-test repair item 8)

The runtime RLS gate now fails on a stale `tools/rls-allowlist.txt` entry (table gained RLS or was
dropped), on an entry without a reason, and on any listed table that still carries a table-level
INSERT/UPDATE/DELETE/TRUNCATE grant to PUBLIC, sham_app or pmis_app. The stale `outbound_channels`
entry is removed: migration 4038 already enables and forces RLS with a definer-only policy on it.
