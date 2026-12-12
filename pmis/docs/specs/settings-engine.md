# Settings engine

One registry, one read door, one write door. Every settings key is declared exactly once in
`settings_registry` (9639 + 9640): group, kind, default, scopes (system/global/project/user/device),
validation, editor (control, section, Arabic/English labels, order), audit policy
(reason/step-up/confirm), consumers (dashboard, PMO, Report Center, mobile, Connect, web) and
sensitivity. `settings_resolve` is the only resolver (user, device, project, global, system, then
the registry default); `admin_save_setting` / `admin_delete_setting` are the only writers for every
layer, and the scoped doors are wrappers over them. Where-used, shipped-default/changed state and
settings search are generated from the registry, never kept as a second catalogue in code.

## Completeness

- `settings_registry_completeness_json()` flags keys present in the settings table, in
  `system_values_catalogue()` or in `settings_scoped` but missing from the registry, and rows
  missing an owner door or a screen. A key with no screen is declared `no screen` explicitly;
  nothing is guessed.
- Confirmation preferences (`ui.show_confirmations`, `ui.confirm_countdown`, 10180) and appearance
  are registry keys like every other key, edited on the Interface section, resolved per
  user/device over the organisation default.
- Settings of settings: who may change settings is the `admin.settings` permission (view/edit),
  every write needs a reason and honours If-Match, step-up and confirmation follow the per-key
  audit policy, sensitive values are masked in catalogue/defaults readers, and the registry table
  itself is behind forced row-level security with no direct app-role access. There is no second
  settings store and no code-side key catalogue; a new key contributes its registry row and its
  screen only, so the admin only chooses, activates and adds data, never coding.
- Consumers read through the resolver/engine doors; a consumer keeping its own fallback default
  or its own key list is a defect, not a shortcut.

## Screens (10181)

- The three keys once declared `no screen` have admin cards in context: `require_mfa` in
  Settings > Security > Passkeys (off by default, step-up + confirmation), `notify_admins.cooldown_minutes`
  in Settings > Alerts > Policy (1 to 1440, default 60), and `imports.master_order_status_derived` in
  Settings > Data > Imports (required open/completed/completion_field). Their declared scopes are global
  only, the layer their readers read; every save goes through `admin_save_setting` with a reason and
  If-Match, validated against the declaration and audited.
- The dedicated Settings Registry screen (Settings > Data > Registry, System Admins) rides the generated
  doors: list/search every key with scopes, default, current value, scoped layers and where-used
  consumers, edit or clear a layer through the one write/delete door with reason, If-Match, declared
  validation/confirmation/step-up, and sensitive values masked. `GET /settings/registry` carries the full
  declaration, the global `value_version` and the layers for this screen.
- Seed declarations were verified against the live files (10181): a key with a dedicated door/screen in
  code is declared with it; a key with none is declared with the engine door and the registry screen,
  which is its truthful editing path, and its source records that. The phantom `sections` row is removed
  while nothing carries it, and the missing `system_values_catalogue()` keys are registered with their
  catalogue limits. Anything the completeness check still flags is shown on the registry screen.

## Automation event

- `settings_changed`: the one write/delete door emits automation `engine_event`
  {source: `settings`, event: `settings_changed`} through `automation_emit_event` (the automation
  carrier) when `automation.settings_changed.enabled` is on. Off by default; full settings
  (`enabled`, `include_scopes`, `exclude_keys`) edited like every key. The subject carries
  key/scope/action only, never a value; an absent or failing automation carrier never fails the
  settings write. An automation rule subscribes with trigger
  `{kind: engine_event, source: settings, event: settings_changed}` and starts off like every rule.

## Known remainder

Audit and CI on the exact head decide readiness; merging is not part of this verdict.
