# Architecture item 22: real RLS on identity/authorization tables

- All sixteen identity tables (users, groups, group_members, delegations and
  children, user_role_assignments and children, roles and defaults, permission
  profiles/grants, field_permissions) get ENABLE + FORCE RLS in migration 4065
  section 5: SELECT only inside a verified session, writes only through the
  BYPASSRLS idm_* doors / migration role, users self-update own row only.
  The nominal `USING (true)` read is gone; a catalogue assertion fails the
  migration if it remains, and db-security case RL-INV-06 keeps it gone.
- Pre-auth session/API-token lookups move to SECURITY DEFINER doors
  (`auth_session_by_token_hash`, `auth_user_row`) returning exactly the
  presented credential's row.
