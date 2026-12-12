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

## Known remainder

Seeded rows whose owner door or screen is not yet verified stay flagged by the completeness check
until verified; the registry screen in the data tab rides the generated where-used/defaults/search
doors. Audit and CI on the exact head decide readiness; merging is not part of this verdict.
