# Company document expiry rule (automation item 1, migration 8035)

Re-land of the rule on current main: the base it needed (company contacts and documents, 0745) is on main; the rule itself was not in any open PR. Depends on the Automation centre (0342) and 0745.

## Spec
- Document type: optional `type_code` (any type when empty).
- Threshold: optional `days` 0 to 365; when empty each document uses the lead days of its type.
- Recipients: the audience of the generic alert rule (System Admins or a module, `contractors` for the module reach), the text in EN and AR, optional link (default `/companies/<id>`).
- Fires once per document and expiry date; expired documents fire once. A renewed document (a later active one of the same company and type) is skipped.
- Settings: none new. The rule is created in Settings > Automation > Rules.

## Reuse and overlaps
- Reuses `alert_rules`, `alert_rule_notify`, `alert_rule_fires` (0342) and the kind patching of 0650. No table, no setting, no permission key.
- No grant: pmis_definer already has SELECT on `company_documents`, `company_document_types` and `external_parties` (0745), so the definer-side daily run reads the documents without any widening.
- Overlap: `company_documents_daily_alerts()` (0745) already sends a fixed alert to the contractor alert roles. It is left as it is; this rule only adds a configurable second channel.
- Not built: sending to the company itself (stays off, belongs to the Report Center contact work).

## Build
Migration 8035 (already on main) (mirror `db/sql/8035_company_doc_expiry_alert.sql`, byte-identical), `alert-rules.service.ts` catalogue, web form fields, EN/AR i18n, mock handler, schema types, openapi enum and history line, API test, web test, Playwright EN/AR spec.
