# Reset at section and system level, and the read-only defaults reference (C2-3)

A setting can be restored to the value it ships with — one section at a time,
or every section at once. Nothing is deleted; the shipped value is written
back, and the change is audited.

## What resets

The catalogue (`settings_reset_catalogue()`, migration 10340) lists every
resettable setting. The shipped values are derived at runtime, never
hardcoded:

- **Data > System values**: every key of `system_values_catalogue()` (timing,
  knowledge and backup rows are picked up automatically when a later group
  adds them), plus the gate key `settings.allow_system_reset` (shipped true).
- **Screens > Interface**: `ui.features` — the seed from `ui_features_seed()`,
  with version 0.
- **Alerts > Notification policy**: `notifications.policy` — the stored seed
  `{"version": 0}` (the view then computes all defaults).
- **Workflow > Idle-task alert**: `tasks.idle_alert` — the stored seed
  `{"enabled": true, "version": 0}` — and the dashboard's stale idle days
  (`dashboard.settings.stale_idle_days`, shipped 2), which is the same limit
  under its other name: only that one field of the stored object resets.

A versioned value is written back with its version moved by one, so a stale
save is refused after a reset. A setting that already holds its shipped value
is left alone (a missing row already means shipped: the readers compute the
defaults).

## What never resets

- The **security** settings: the catalogue has no security section, so a
  system reset never touches them.
- **Identity and brand**: they reset separately, by their own decision.
- **Personal settings**: they live in `users.ui_prefs`, not in the settings
  table, so they are out of reach by construction.

## The flow

Every reset starts with a dry-run preview: what would change, with the value
now and the shipped value. The reason is mandatory (at least 3 characters).
The confirm counts down 5 seconds and cancel is always available — a reset
cannot be undone, and the preview is the last look before it happens.

- **Section reset** (`POST /settings/sections/<tab>-<section>/reset`): needs
  `admin.settings` edit for all regions and a reason. One audit row per reset
  key (`settings_reset`, before and after).
- **System reset** (`POST /settings/reset-all`): needs a System Admin, a
  step-up, a reason, and the gate key open. One audit row per reset key plus
  one aggregate row (`settings_reset`, entity `all`), and the System Admins
  are told in-app (a `security_alert` notification linking to
  Settings > Data > Changes).
- A section with no catalogue entries answers 422 (`/section:nothing_to_reset`)
  and names the resettable sections.

## The gate key

`settings.allow_system_reset` (the settings of settings, m-8) says whether a
System Admin may reset all settings at once. It is seeded true and changed
only by a System Admin with a reason (`PUT /settings/allow-system-reset`,
audited). The switch sits on the settings home, next to the system-reset
button. Turning it off forbids a system reset (403 `action_forbidden`); it
never affects a section reset.

## The defaults reference

Settings > Data > Defaults lists every resettable setting with the value it
ships with, live from the reset catalogue (`GET /settings/reset-catalogue`).
It is read-only: a setting is changed on its own page. When
`GET /settings/defaults` lands (S2-5) this page reads from it instead; until
then the reset catalogue is the live source, so the reference never drifts
from what a reset restores.

The gate key is searchable too: it joined the deep-search catalogue
(migration 10342, which patches `settings_search_catalogue()` in place from
its own live body — the 10341 file itself is never edited).

## Server

Migrations 10340 and 10342 (contract 0.15.10342), on the settings screens
controller. All functions are SECURITY DEFINER, owned by `pmis_definer`,
PUBLIC revoked; `pmis_app` executes the readers and the doors only. No table,
no grant on data, no new permission key.

## Tests

- `SettingsReset.test.tsx`: the resettable sections as they travel in the URL,
  the mandatory reason, value rendering, the reset button on a resettable
  section and not on any other, the defaults route.
- `settings-reset.test.ts` (own database, `TEST_DATABASE_URL_RST`): the
  catalogue (every section, every shipped value, System Admin only), the
  section preview (before and after, version moved), the 422 for a section
  with nothing to reset, a section reset by a delegate (audited per key, the
  idle limit back to 2), the gate key restored by a section reset, a system
  reset (3 keys, aggregate audit row, the System Admins told), a system reset
  needing a System Admin, a step-up and the gate key open, a body with
  anything but the reason refused, 401 without a session.
- `settings-search.test.ts`: the catalogue-equality check now reads the live
  catalogue (which migration 10342 extends) instead of the frozen 10341 file.
