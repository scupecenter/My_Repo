# DAY1-1: import template test from the system schema

A new API test downloads every active data_import template and compares it to the system: the header row equals `tpl_columns(register_key)` in order, the checksum in the hidden `_tpl` sheet equals `tpl_header_checksum`, and each `field` column is a field of the register in `register_fields`. A register field that is added or removed without the template following is caught in CI. Test only, no behaviour change, no migration. Runs in CI (shares the template advisory lock 770101).

Excluded: TPL-MASTER and stream templates (own part structure, covered by templates-master and templates-streams tests).
