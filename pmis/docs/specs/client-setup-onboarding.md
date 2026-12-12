# Client Setup: migration/import and commercial checklist (migration 10870, contract 0.15.10870)

## Where it lives
Settings has one clearly labeled first tab for everything about setting up a client at
installation: **Client Setup / إعداد العميل** (tab key `client-setup`, not hidden behind
advanced mode). This change adds two admin-only sections to that tab:
`migration-import` and `checklist`. Client branding and the trial period belong to the
same tab as their own sections, so an admin finds every client-installation topic in
one place. The internal identifier of the installation is never shown or changed here.

## Migration/import (off by default)
Setting `client_setup.migration_import`, changed only through its settings door
(reason, If-Match, audited): `enabled` (false), `allowed_entities`, `max_rows`,
`max_file_mb`, `duplicate_policy` (`skip`/`update`/`fail`), `allow_update_existing`,
`require_reason`, `allow_undo`, `default_region_code`, `notify_on_complete`.

Flow, safe by design:
1. The admin picks an entity (sites, users, companies, document types), chooses a
   CSV, TSV, JSON or Excel (.xlsx) file from the client's old system, names the
   source, and maps source columns to target fields.
2. Preview stages every row (`client_import_runs` + `client_import_rows`) and reports
   create / update / skip / error per row with reasons. Preview writes nothing to the
   target tables.
3. Apply runs per row inside its own savepoint: one bad row is recorded and never
   corrupts or rolls back the good rows. Counts and per-row errors stay on the run;
   a CSV report downloads the full result.
4. Undo deactivates rows the run created and restores the before-snapshot of rows it
   updated. Nothing is hard-deleted.
5. Every settings change, preview, apply and undo is audited with a reason.

Imported users are created `pending_assignment` with no credential; they gain access
only through the normal assignment flow. Imported sites need a region (row
`region_code` or the `default_region_code` setting) and join the latest published
workflow version. Register data keeps using the existing template import; this screen
links to it instead of duplicating it.

## Commercial checklist (off by default)
Setting `client_setup.commercial_checklist`: `enabled` (false), `require_owner`,
`require_evidence`, `notify_overdue`, `overdue_grace_days`, `allow_custom_steps`.

Seeded steps from sale to operation: installation, branding, trial, users,
permissions, data import, documents, training, go-live. Each step carries status
(pending / in progress / done / blocked / not applicable), owner, due date, evidence
link, notes, completion stamp, and a live verification computed from the system
itself (for example: data import verifies only when an import run has applied;
users verifies when more than one active account exists), so completion is checked,
not just ticked. Steps link to the settings screen that owns the work. Custom steps
can be added when allowed; reset re-adds missing default steps and never deletes
progress. All changes are audited with a reason.

## Notifications (central unit, off by default)
Both sends go through the one central notifications unit (`notify_emit`), with their
kinds registered in its catalogue (`client_setup_import`,
`client_setup_checklist_overdue`), so its type and method settings govern them.
With `notify_on_complete` on, applying an import run tells every System Admin it
finished, with the applied/skipped/error counts and a link to the import screen.
With the checklist on and `notify_overdue` on, the daily job
(`client_setup_overdue`) tells each overdue step's owner — or every System Admin
when the step has no owner — at most once per person, step and due date per day.

## Security
Both features are admin settings (`settings` view/edit), off by default, and nothing
activates by itself. New tables have row-level security with no policy; only
SECURITY DEFINER doors read or write them. No new permission key, role, or secret.
