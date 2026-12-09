# DAY1-1: import template test from the system schema

A new API test downloads every active data_import template and compares it to the system: the header row equals `tpl_columns(register_key)` in order, the checksum in the hidden `_tpl` sheet equals `tpl_header_checksum`, and each `field` column is a field of the register in `register_fields`. For a bounded sample of six templates the unchanged file is also passed through the import pipeline and every column is recognised: the only refusal is the 422 `validation_failed` "The file has no data rows." on `/file`, never a `template_rejected` header, checksum or version one. A register field that is added or removed without the template following is caught in CI. Test only, no behaviour change, no migration. Runs in CI (shares the template advisory lock 770101).

Excluded: TPL-MASTER and stream templates (own part structure, covered by templates-master and templates-streams tests).

Source: owner 2026-11-26 22:50 (the system is the reference, not the Excel file). The test generates each template from the system schema and runs it through the import. Steps 2 and 3 of that proposal (README and agent docs point to the system; delete the Excel file in a separate PR) are separate and not in this PR.
