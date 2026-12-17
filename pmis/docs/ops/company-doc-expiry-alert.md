# Company document expiry alert

Company documents and certificates carry an expiry date and a document type with lead days (Settings, Company documents). The built-in daily notice (0745) already tells the contractor coordinators. The alert rule kind `company_doc_expiry` (Settings > Automation > Rules, migration 8035) adds a rule of your own: your audience and your wording. The user guide is `docs/customer/company-doc-expiry-rule.md`.

- Params: `type_code` (optional, narrows the rule to one document type), `days` (optional, 0 to 365) and `repeat_weekly` (optional boolean, default false). Without `days`, the window is the lead days of each document type.
- Fires once per document and expiry date for every active document of an active company that has expired or whose expiry date is inside the window. It does not repeat unless the rule sets `repeat_weekly` (8855): then an expired, not renewed document fires again once per full 7 days past its expiry date (period `exp:<expiry date>:w<n>`). Documents without an expiry date are never checked.
- A document that was renewed (the same company and type holds an active document with a later expiry date) is skipped.
- Audience, wording and link are those of the alert rules (0342); the default link is the company page. Company documents are central, so there is no region filter.
- Placeholders: `{{company}}`, `{{type}}` (the document type label), `{{date}}` (the expiry date), `{{days}}` (days left, negative once expired).
- In-app only, nothing public. The rule never blocks an order or an assignment and changes no record. The built-in daily notice of 0745 stays as it is.
- Stored in the existing alert rule tables: no new table, nothing added to the data reset plan.
- The daily job `alert_rules_run` evaluates it, and each fire is recorded in `alert_rule_fires` (period `exp:<expiry date>`, target the document id).
Company documents and certificates carry an expiry date and a document type with lead days (Settings, Company documents). The built-in daily notice already tells the contractor coordinators. The alert rule kind `company_doc_expiry` (Settings, Security, Alerts) adds a rule of your own: your audience and your wording.
- Fires weekly for every active document of an active company that has expired or expires within the lead days of its type. Documents without an expiry date are never checked.
- Audience: system admin or the holders of the rule's module (use `contractors`). Company documents are central, so there is no region filter.
- Placeholders: `{{company}}`, `{{type}}`, `{{date}}` (the expiry date), `{{days}}` (days left, negative when expired).
- In-app only, nothing public. The rule never blocks an order or an assignment and changes no record.
- The daily job `alert_rules_run` evaluates it, once per document and week (`alert_rule_fires`).
