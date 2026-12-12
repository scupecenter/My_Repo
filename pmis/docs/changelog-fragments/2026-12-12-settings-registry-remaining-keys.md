# 0.15.10183 — Settings registry: the last unregistered keys

A full re-scan of the code corpus (settings seeds, `calc_setting` / `log_setting` readers, direct
settings reads in SQL and TypeScript, guarded-key triggers, `system_values_catalogue()`, dynamic key
prefixes) found ten live keys still missing from the settings registry. All ten are declared once with
their verified default, validation, global scope, Arabic/English editor labels, owner door, screen and
where-used consumers: `calc.rfi_not_before_gate`, `security_alerts`, `forms.blank_rows.DN`,
`forms.blank_rows.RN`, `forms.blank_rows.PAC`, `email_change.verify_hours`, `stepup_max_age_seconds`,
`system.contract_version`, `logs.integrity.sync_max_rows` and `library.archive`. No default changes and
admin-set values are untouched.

Registry key validation is widened from lowercase-only to a lowercase first letter followed by letters,
digits, `.` `-` and `_` (table CHECK, the register door and the API schema), so the live
uppercase-suffix `forms.blank_rows.<KIND>` keys register; every existing key still matches. The
completeness check now reports empty `in_settings_missing`, `in_scoped_missing` and
`in_system_values_missing` overall.
