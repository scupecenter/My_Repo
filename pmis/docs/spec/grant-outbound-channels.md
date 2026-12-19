# Least-privilege grants for outbound_channels (MF-GRANT-OUTBOUND-CHANNELS, N-063)

Status: built in this PR (PR #2372). No migration, no contract change.

## Why
`outbound_channels` holds the messenger channels and their encrypted key. The app role must not write it and must not read the key.

## What this PR changes
`pmis/db/sql/app_grants.sql` gets one idempotent `DO` block:
- Returns at once when `public.outbound_channels` does not exist yet (the table and its definer doors come with the N-063 migrations).
- Revokes all rights on the table from `pmis_app`.
- Grants `SELECT` on the listed non-secret columns only, and only those that exist: channel, enabled, provider, sender, templates, max_attempts, backoff_minutes, version, updated_at, updated_by, to_recipient (the last comes with the second N-063 migration).
- `secret_enc` is never granted. It is read only by `outbound_claim_channels` (owner `pmis_definer`).

## Not changed
No other grant, no table, no migration, no permission widened.

## Rollout
Applies when `app_grants.sql` runs. A no-op until the table exists. An Arabic and English changelog fragment is in the PR.
