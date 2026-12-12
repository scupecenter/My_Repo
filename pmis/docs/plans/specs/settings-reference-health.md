# Settings reference health check (links review gap 8, with 37, 38 and 41)
Status: built in this PR. Additive and read only. No table, column, trigger, setting or permission key. Migration 4080 adds one STABLE function.

## Why
Several settings are checked only when saved. Later a field is hidden, a register retired, a role removed, and the setting points at nothing and does nothing, silently. An alert rule aimed at a misspelled module notifies nobody.

## What
- `settings_reference_health()` returns a jsonb list of `{area, ref, problem}`. It never returns record data.
- `GET /reports/settings-health` (settings view) and a "Run the check" button at the bottom of Settings > Data > Quality (EN and AR). It runs only when pressed.
- Families checked: register links (link field, label fields in the target register), enabled link triggers (source field, target field), active link fills (the link, the source field, the target field), enabled alert rules (module audience, register key param, `/registers/<key>` link), SLA end events of gecol and hlc, enabled derive rules (registers, link field, source field), duplicate-row policy register keys, staff registry visibility entries (user, role, group).
- Module keys known: register definitions, permission grants, role default modules, user role assignment modules.

## Not covered
- The route of an alert rule link other than `/registers/<key>` (routes live in the web app).
- Mail kinds and notification policy columns: shown on their own screens already.
- Radar entries: their storage was not confirmed, so they are not read here. Link fills are read (`register_link_fills`, 0772).
- The two hand-kept lists of gap 40 (API token scopes, guest modules) are a test concern, not a runtime check.
- It reports; it never repairs anything.

## Rollout
Grants: EXECUTE on the function to pmis_definer and pmis_app (convention). Rollback: do not call it; drop the function.
