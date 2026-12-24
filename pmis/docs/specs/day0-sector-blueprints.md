# Day-0 onboarding wizard and sector automation blueprints (migration 99974, contract 0.15.99974)

## Day-0 onboarding wizard

Settings > Client Setup > Day-0 (`/admin/settings/client-setup/day0`), admin only.
One resumable, audited walk from the screen only — no code and no manual
environment file at activation time:

1. Domain, branding (identity / white-label: name, logo, colours, font, default
   theme), sign-in identity and two-step verification — the 9962 setup steps,
   still required.
2. Positions and permissions: the positions catalogue, permission profiles and
   assignments (data-entry level, then review/approve) from Settings > Access.
3. Connectors and connection tests: each connector's data and sealed secret are
   entered on its settings screen, the connection is tested there, then it is
   activated. The wizard reads the Connect framework state (enabled connections,
   passing tests) live.
4. Initial data: migration/import runs and the commercial checklist.
5. Licence and backup (optional), then activation: the completion gate refuses
   until every required step is done and names the missing ones.

Every step shows live verification computed from the system itself, links to the
screen that owns the work, and records done/skipped/pending with a reason and an
audit row (`day0_step_record`, `day0_complete`). State persists in
`installation_setup_steps`, so leaving and returning resumes exactly.

Full settings (`client.day0_wizard`, on by default so a fresh install sees it):
`enabled`, `show_banner`, `require_positions`, `require_connectors`,
`require_initial_data`, `allow_skip_optional`, `require_reason`. Changed only
through its door with a reason and If-Match, audited
`day0_wizard_settings_update`.

## Sector automation blueprints

Settings > Alerts > Sector blueprints (`/admin/settings/alerts/sector-blueprints`),
admin only, off by default. Ready-made packs, telecom first (site delivery,
acceptance and handover, operations watch), then construction, energy and
utilities, healthcare, education, logistics and a general governance pack.

Each pack is rule, loop, escalation and report templates. The admin picks the
instance code, the register register-bound rules bind to (from the live
catalogue), idle days, report cadence and whether rules start enabled, then
previews: preview validates every trigger and action against the automation
engine's own checks and reports code collisions, writing nothing. Apply creates
ordinary automation flows through `admin_automation_flow_save` in one audited
door, so the one engine, fire journal and audit apply unchanged. An applied
instance can be enabled, disabled and deleted (its flows go with it), each with
a reason, an If-Match version and an audit row
(`sector_blueprint_apply/enable/disable/delete`). No programme layer is forced:
scheduled and weekly rules bind to no register and no project.

Full settings (`automation.sector_blueprints`, off by default): `enabled`,
`require_preview`, `allow_register_rules`, `max_instances`,
`default_enabled_on_apply`, `allow_delete`. Changed only through its door with
a reason and If-Match, audited `sector_blueprints_settings_update`.

## Security

No new permission key or role: admin.settings view/edit everywhere, as the
screens these extend. Blueprint instances are row-level-security forced and
door-only; applying a blueprint needs a System Admin because the automation
flow door does. Nothing activates by itself: blueprints are off by default and
applied rules start disabled unless the admin chooses otherwise.

## Zero-Code Starters and portfolios by default (99978)

Portfolios are enabled by default: they group projects directly, with no
programme layer and no Project Group. An explicit admin off in
Settings > Dashboard > Portfolio is preserved. Advanced PMO features
(enforcement, AI, external portal) stay optional admin activations in
Settings.

The Zero-Code PMO starters blueprint applies in one click (preview, then
apply) as eight ordinary automation flows over the existing engine:
Intake, Gate completeness check, Change request and impact, Delay and
critical-risk escalation, Cross-portfolio resource conflict, Steering
meeting preparation, Closure conditions, and Benefits follow-up (which
creates the follow-up entry automatically through the existing create
action, then notifies). Applied instances enable, disable and delete with
a reason and audit, exactly as the sector blueprints.

## WBS ownership

`pmo-wbs` is the sole owner of core WBS logic (nodes, graph, levelling,
structures, sequence and assignment). `pmo-wbs21` is not a duplicate and must
not be deleted: it is only the AI draft-session/dispatch layer over that core.
New core WBS rules belong in `pmo-wbs`; draft-session behaviour belongs in
`pmo-wbs21`.
