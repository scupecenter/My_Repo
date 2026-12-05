# Rollback: two-factor for System Admin accounts (S-1, migration 3011)

The policy is **off in the database**. An upgrade that ships migration 3011 changes no
sign-in behaviour: `auth_mfa_required` only gains the System Admin condition while
`security.mfa_admins.enabled` is true, and the stored setting starts false. A fresh or
unattended install never turns it on (decZ88).

Rollback has three levels, from softest to hardest. Take the softest that fixes the problem.

## 1. Turn the policy off (normal rollback)

Settings > Security > Two-factor for administrators: switch it off. The save is step-up,
reasoned and audited (`mfa_admins_update`). Existing sessions are untouched; the next
sign-in is back to password (or the global `require_mfa` policy, if that is on).

No admin can reach Settings (lost authenticator, every admin locked out): use the
installer door on the server, `pmis/tools/install/reset-two-factor.sh` (RUNBOOK section
10). It resets one account's two-factor, or issues a one-time enrolment code, or switches
two-factor off for one account as a last resort. Each run writes an audit row.

## 2. Turn the policy off in the database

Only if the API cannot run at all. As the definer role:

```sql
SELECT public.admin_set_mfa_admins(false, 'rollback: <why>', NULL);
```

Same audited write as the Settings page. If even that is unavailable, update the guarded
setting row directly as `pmis_identity_owner` and insert the audit row by hand.

## 3. Full code rollback (remove the feature)

Migration 3011 is additive: three new functions owned by `pmis_definer`, one
`CREATE OR REPLACE` on `auth_mfa_required`, one installer-door function owned by
`pmis_identity_owner`. To back it out:

1. Revert the deploy to the build before this change (API and web). The old code never
   calls the new functions; the extra setting row is ignored.
2. Restore the previous `auth_mfa_required` body (migration 0143's definition: the
   context check, the exemption, the global `require_mfa` read, then `RETURN false`)
   with `CREATE OR REPLACE`, same owner and grants as before.
3. Drop what 3011 added:

```sql
DROP FUNCTION IF EXISTS public.admin_set_mfa_admins(boolean, text, integer);
DROP FUNCTION IF EXISTS public.mfa_admins_state();
DROP FUNCTION IF EXISTS public.mfa_admins_value();
DROP FUNCTION IF EXISTS public.idm_installer_require_two_factor(text, text);
DELETE FROM public.settings WHERE key = 'security.mfa_admins'; -- optional; harmless to keep
```

No user data is touched: two-factor enrolments (`user_totp`) and audit rows stay as they
are. Re-applying 3011 later is safe; the setting starts off again if the row was removed.
