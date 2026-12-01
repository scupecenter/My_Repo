# Settings: Shared templates screen (WH-26)

Builds on ENG-9b (shared record templates, migration 1447/1457). No migration, no contract change, no new grants: this slice is the management screen only.

## Goal
The shared-template library behind "Start from a template" gets a home: Settings > Registers > Shared templates. An administrator keeps the library tidy (rename, hide), and anyone can move templates between the shared library and their own list (Copy to mine, Share this).

## Screen
- Register picker (the register catalogue; the shared list, my list and the picker all follow the chosen register).
- **Shared templates**: name (with record type), last change. Actions per row:
  - **Copy to mine** (everyone): writes a personal template with the same name, record type and plain values. No reason; the duplicate-name rule of personal templates applies.
  - **Rename** (admin.settings edit, all regions): a dialog with the new name and a mandatory reason; saved through `shared_tpl_save` with the same id, so the values and record type are untouched.
  - **Hide** (admin.settings edit): a dialog with a mandatory reason; archived through `shared_tpl_archive`. Hidden templates leave the list and stay recoverable in the audit/history, as ENG-9b defines.
- **My templates**: name (with record type), last change. Action per row:
  - **Share this** (admin.settings edit): a dialog with a mandatory reason; writes a shared template with the same name, record type and plain values. The personal template stays.
- While the `shared_templates` interface feature is off, the screen says so and the shared list stays empty (the API answers the same way).
- Manage buttons (rename, hide, share) show only for a System Admin or an all-regions admin.settings delegate; the server enforces the grant either way.

## Out of scope (stays as ENG-9b built it)
Creating a template from scratch (the record form's template bar), choosing a template when starting a record, the archived-list view, and label:name search. "Start from" on site create is not approved and stays out.

## Permission model
No new grants in this slice. ENG-9b's rule stands: shared writes need admin.settings (all regions) with a reason and are audited; personal writes are the caller's own.

## Connections
- ENG-9b API and doors (`shared_tpl_list/save/archive`, `record_tpl_save`) — reused unchanged.
- `ui.features.shared_templates` gates the shared list, as ENG-9b defined.
- Settings > Registers navigation gains one section; no settings structure change.
