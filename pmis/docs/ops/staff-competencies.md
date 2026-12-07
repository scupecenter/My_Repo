# Competencies register (FT2-13, migration 8616)

A register of who holds which skill or certificate, at what level, assessed when, and valid until when. It covers own staff and contractor staff.

- Key: `staff_competencies`. Not site-scoped, several records, two approval levels. Sections Holder, Competency, Validity, Remark.
- Holder: employee number, name, optional user account (a user field) and contractor or team. A holder without an account is a name only.
- Lists: CompetencyType and CompetencyLevel (Settings > Dropdown lists).
- Template: TPL-STAFF-COMPETENCIES (match keys employee number and competency).
- Expiry radar: `expiry_date` is added to the setting `expiry.radar` (60, 30, 7 days) when the register has no entry. The Matrix holders of the register are told in the bell. Edit it in Settings.
- Permissions: the register has its own module `competencies` (full operational actions: view, create, edit, delete, approve, export, import, download_documents, view_audit), separate from `contractors`. No grant or Matrix row is added; grant the actions in the profile editor (Settings > Roles and permission profiles). Until a profile grants View, only a System Admin opens it and it is listed by the unopenable-modules check.
- Data reset: one part (`staff_competencies`) in `data_reset_parts()`.
- Fields, form rules and show-when rules are edited in Settings > Register columns.
- Side menu: entry "Competencies" (nav key competencies, the module key) in the Registers group (hideable and movable in Settings > Navigation).
