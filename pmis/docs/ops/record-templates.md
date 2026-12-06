# Record templates: personal and shared

Personal templates: contract 0.15.621 (migration 0741). Shared templates (ENG-9b): contract 0.15.1457 (migration 1447/1457). Management screen (WH-26): Settings > Registers > Shared templates.

## How it works
1. In a record form, "Save as template" stores the plain field values under a name (personal, the caller only). Starting a record from a template copies those values into the form; the normal create still runs.
2. A shared template is the same idea for everyone, managed by an administrator. It shows in the template bar of the register while the `shared_templates` interface feature is on.
3. Settings > Registers > Shared templates manages the library per register: Copy to mine (shared to personal), Share this (personal to shared), Rename and Hide (shared). Rename, hide and share need admin.settings (all regions) and a reason; every write is audited by the doors.
4. Hidden shared templates leave every list; the audit and history keep what happened. Nothing is deleted.

## Rights and audit
- Personal templates belong to the caller; nobody else reads them.
- Shared templates are readable by everyone while the feature is on; writes need admin.settings (all regions) with a reason (`shared_tpl_save`, `shared_tpl_archive`).

## Not in this slice
Templates never store a record, site, party or file id; they are plain values only. The archived-shared list has no screen yet.
