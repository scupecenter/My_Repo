# AU-09: claimed tasks return when a user is deactivated

Story: docs/spec/stories-auth-and-users.md, AU-09. Migration 5087 (mirror db/sql/202701021700_return_claims_on_deactivation.sql, byte-identical). The number was checked against main and every open PR head: free.

## Design
- AFTER UPDATE OF status trigger on users, when the new status is disabled and the old one is not. It sits on the table, so idm_set_user_status, idm_delete_user and any later path are covered.
- For each task of that user in state open, entry, in_review or in_approval: clear ball_in_court_user_id, version + 1, updated_at, and write an audit row (task_claim_returned). One summary row (user_claims_returned) with the count.
- Suspended accounts keep their claims. Done states are untouched. A level whose only eligible holder is the deactivated user still shows in the holder_deactivated alert (0140).
- Setting: users.return_claims_on_deactivation, group sessions, unit switch, 0 or 1, default 1. ops_limits_catalogue() is patched in place (anchored, idempotent).
- Function: SECURITY DEFINER, owner pmis_definer, PUBLIC revoked. No new permission key, no grant to pmis_app.

## Checks
- Full PG16 replay of all migrations clean.
- apps/api test return-claims-on-deactivation.test.ts (5 tests), absences-reassignment.test.ts and ops-limits.test.ts pass.
