# Competencies register (FT2-13, migration 8613)

A register of who holds which skill or certificate, at what level, assessed when, and valid until when. It covers own staff and contractor staff.

- Key: `staff_competencies`. Not site-scoped, several records, two approval levels. Sections Holder, Competency, Validity, Remark.
- Holder: employee number, name, optional user account (a user field) and contractor or team. A holder without an account is a name only.
- Lists: CompetencyType and CompetencyLevel (Settings > Dropdown lists).
- Template: TPL-STAFF-COMPETENCIES (match keys employee number and competency).
- Expiry radar: `expiry_date` is added to the setting `expiry.radar` (60, 30, 7 days) when the register has no entry. The Matrix holders of the register are told in the bell. Edit it in Settings.
- Permissions: the register uses the existing module `contractors`; no permission key, grant or Matrix row is added or changed.
- Data reset: one part (`staff_competencies`) in `data_reset_parts()`.
- Fields, form rules and show-when rules are edited in Settings > Register columns.
- Not included: a side-menu entry (nav files untouched; the register is reached from Registers and the data screens).
