# Link enforcement only after an existing-data check (links review gap 5)
Status: built in this PR. Additive. No table, column, trigger or setting. Migration 4081: two functions and a patch of the save door. Nothing is switched on by this PR.

## Why
Enforce on a register link checks the value when a record is saved; records already saved are not checked. Switching it on over bad data makes those records fail on their next save. Soft integrity (seeded links enforce off) is the state today.

## What
- `register_link_enforce_check(register, field, target_register)`: counts over the current, not voided records: with a value, pointing at nothing Enforce would accept on save (orphans: no current target record in the link's target state — approved by default, so a voided or in-entry target is an orphan — of the link's target record type, passing its data filters), pointing at a target in another site. The target register is explicit, so a link not declared yet is checked against the target it is about to be declared with (the defaults its row will take) instead of returning nothing. The two-argument form is the declared-link read behind the check endpoint. Counts only.
- `register_link_enforce_guard(register, field, same_site, target_register)`: refuses with 422 `existing_data` and the counts when there is any orphan, or, when same site is on, any other-site row.
- The save door `admin_register_link_catalogue_save` (patched in place from its live text, idempotent) calls the guard when a link goes from not enforced to Enforce, when same site goes on under Enforce, and when a new link is declared with Enforce. Switching off is never blocked.
- `GET /settings/register-links/check?register=&field=` (settings view) and a Check button per row on Settings > Register links (EN and AR) show the counts before you switch.
- The existing runbook for the five links (draft #2017) stays the way to clean data; this makes the order impossible to get wrong.

## Not covered
- Other-site rows are only counted when the link is same site; otherwise they are shown, not blocking.
- A voided source record is ignored; a voided (or otherwise not in the target state) target record counts as an orphan, as it would fail on save. A record deleted later can still orphan a link (Enforce checks at save).
- Records that the caller cannot read still count (the check runs as the definer and returns counts only).
- Not run locally; CI is the first run.

## Rollout
Grants: EXECUTE on the functions to pmis_definer; the two-argument check also to pmis_app (convention). Rollback: revert; the patched door is restored by re-running 0713's function.

## Added: check all links in one pass
A "Check all links" button on Settings > Register links (System Admin, same `can_edit` gate as the switches) calls `GET /settings/register-links/check` once per link and shows each result in the Existing data column. Read only, no new endpoint, table or key. A link whose check fails keeps its previous result.
