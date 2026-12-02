# U-03 step 2: recipient resolvers and a module-aware writer (migration 3911)

## Scope
- `notif_admin_ids()`: active System Admins (active, not deleted, not break-glass), the same rule as `p4b_admins()`.
- `notify_admins(event, entity, entity_id, title, body, link)`: `notify()` to those people.
- `notify_module(..., module_key)`: `notify()` that also sets `module_key`, the one thing the security and system notices set with a direct insert today.
- Spec basis: `unified-record-tools.md` U-03 in `docs/plans/specs/notify-pipeline.md`; the guard is in the step 1 PR.

## Variants found (not changed here)
Admin lookups differ today: 044 and 054 notify admins without the deleted and break-glass filters; 060 `p4b_admins()` has them. Converting a site to `notify_admins` changes its recipient set only where that filter matters, so each conversion PR names it.

## Excluded
- Converting the 56 baseline files (next PRs, by module, each with a same-users-same-rows test). Team-lead, region-lead and holder resolvers (each needs its table read first).

## Rollout
Additive functions, owner `pmis_definer`. No table, RLS, role or permission key. EXECUTE: `notif_admin_ids()`, `notify_admins(text,text,uuid,text,text,text)`, `notify_module(text,text,uuid,uuid[],text,text,text,text)` to `pmis_definer` and `pmis_app`; revoked from PUBLIC.
