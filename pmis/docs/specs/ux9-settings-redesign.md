# UX9 - Settings redesign (grouped pages, shared components, high-risk safety)

Status: draft. Contract 0.15.1391, migrations 1390 (Settings UI preferences table `settings_ui_prefs`, mirror `db/sql/1390_settings_ui_prefs.sql`) and 1391 (settings defaults view `settings_defaults_v`, mirror `db/sql/202701021356_settings_defaults_v.sql`).

This branch groups the settings screens into a sidebar with a start page and one page per group, and rebuilds them on shared UI components. It also wires the high-risk actions behind a single safety card with typed confirmations.

## Shared components (all new screens are built from these)

- **SaveBar**: sticky bottom bar shown whenever the page has unsaved changes. Save and discard buttons; the bar counts the dirty fields. Leaving the page with unsaved changes shows a confirmation. The bar announces itself to screen readers.
- **Field / SettingsSection / ConfirmTextField**: consistent field wrappers (label, description, error, help text), section cards with title and description, and a confirm-by-typing control used for destructive actions.
- Shared **Toast** and **Banner** for success and error feedback.

## High-risk actions

- **Reset all settings**: the countdown to the next automatic data reset is now wired to the real data-reset run, not a static number.
- **Delete my data**: ends with the real final delete step for the user; it cannot be undone. Behind typed confirmation.

## Grouped sidebar

- A **settings start page** gives an overview and deep links into each group.
- Each **group page** shows only its own fields and its own SaveBar.
- `GET /settings/defaults` (1391) returns the effective defaults so a page can pre-fill fields and show what changes from the default.

## Row defaults

- List rows in settings follow the default row layout defined in contract 0.15.1391: label, current value, and an inline reset-to-default action where the field has a default.

## Out of scope

- New settings fields; this branch rearranges the existing ones.
- Permission and security screens.
