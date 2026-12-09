# Company document expiry rule (automation item 1, m160)

Status (checked against main 2026-12-09): 9 of 9 points executed, 0 open.

Owner approval relayed by Main on 2026-11-28 (automation 1). Depends on the company documents (PR #620, migration 0745) and the Automation centre (PR #575).

## Proposed spec
- Document type: optional `type_code` (any type when empty).
- Threshold: optional `days` 0 to 365; when empty each document uses the lead days of its type.
- Recipients: the audience of the generic alert rule (System Admins or a module, `contractors` for the module reach), the text in EN and AR, optional link (default `/companies/<id>`).
- Fires once per document and expiry date; expired documents fire once. A renewed document is skipped.
- Settings: none new. The rule is created in Settings > Automation > Rules.

## Reuse and overlaps
- Reuses `alert_rules`, `alert_rule_notify`, `alert_rule_fires` (0342) and the kind patching of 0650. No table, no setting, no role grant widened.
- Overlap: `company_documents_daily_alerts()` (0745) already sends a fixed alert to the contractor alert roles. It is left as it is; this rule only adds a configurable second channel.
- Not built: sending to the company itself (stays OFF, belongs to the Report Center contact work).

## Build
Migration 8035 (mirror `db/sql/8035`), `alert-rules.service.ts` catalogue, web form fields, EN/AR i18n, mock handler, schema types, openapi enum and history line, API test, web test, EN/AR e2e spec.

## Done (verified 2026-12-09)

- Optional type_code filter: db/sql/8035_company_doc_expiry_alert.sql
- Threshold days 0 to 365, else the lead days of the type: 8035 sql; api/test/alert-rules.test.ts
- Recipients, EN and AR text, optional link (default /companies/<id>): 8035; web pages/settings/AlertRules.tsx
- Fires once per document and expiry date; renewed document skipped: 8035 sql (not line-checked)
- No new table or setting; reuses alert_rules (0342): 8035 header
- Migration 8035 and byte-identical mirror: db/sql/8035 and migration 8035
- API catalogue entry, openapi enum, schema types: api/test/alert-rules-api.test.ts; web api/schema.d.ts
- Web form fields, EN/AR, mock handler: AlertRules.tsx, AlertRules.test.tsx
- Tests: API, web, e2e EN/AR: web/e2e/companyDocExpiryRule.spec.ts
