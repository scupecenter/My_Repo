# Spec: company document expiry rule

Alert kind `company_doc_expiry` of the generic alert rules (Settings > Automation > Rules), migration 7231.

- Params: `type_code` optional (any type when empty), `days` optional 0 to 365 (empty means the lead days of each document type).
- Fires once per active document of an active company and expiry date, including already expired ones. A renewed document is skipped.
- Audience, EN/AR text and link are those of the alert rule (default link `/companies/<id>`). Placeholders: `{{company}}`, `{{type}}`, `{{date}}`, `{{days}}`.
- No new setting, table, role or grant. Information only. The fixed daily alert of the company documents stays.
- Plan: `docs/plans/2026-11-28-company-doc-expiry-rule.md`. Customer text: `docs/customer/company-doc-expiry-rule.md`.
