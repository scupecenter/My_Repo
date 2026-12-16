# U-03 step 2: notify_admins (migration 9486), after ENG-24 (4919, merged as #1943)

## What ENG-24 (4919) already has, reused
`notify_admin_ids()` (the one admin set), `notify_emit()` (multi-recipient write, region, module key, five dedupe modes), `notify_one()`, `notify_kind_checked()`, `notify()` re-implemented over `notify_emit`, the `notifications.module` switch.

## What this PR adds (ENG-24 lacks it)
`notify_admins(event, entity, entity_id, title, body, link)`: `notify()` to `notify_admin_ids()`. One call for the most common recipient group, with notify()'s validation. Nothing else: the earlier draft of this PR also had `notif_admin_ids()` and `notify_module()`; both are dropped because `notify_admin_ids()` and `notify_emit(..., p_module)` do the same.

## Variants found (not changed here)
Admin lookups in 044 and 054 lack the deleted and break-glass filters; 060 `p4b_admins()` has them. ENG-24 producer waves name the recipient set per conversion.

## Not in this PR
Converting callers (ENG-24 waves W2 to W4). Team-lead, region-lead and holder resolvers: each needs its table read first.

## Rollout
Additive function, owner `pmis_definer`, revoked from PUBLIC. No table, RLS, role or permission key. EXECUTE: `notify_admins(text,text,uuid,text,text,text)` to `pmis_definer` and `pmis_app`. Requires 4919 (in main); the actor-or-signed-job proof is in the function itself, consistent with 9485.
