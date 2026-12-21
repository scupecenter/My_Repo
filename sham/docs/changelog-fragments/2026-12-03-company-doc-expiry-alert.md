## Automation centre: the company document expiry alert (8035)

### Added
- An alert type company_doc_expiry (migration 8035 in main) with two optional parameters: type_code to specify one document type, and days (from 0 to 365) for a special window; without them the alert days set for the document type are used. It fires once per document and expiry date, and a renewed document is ignored. Notifications only, with no change to permissions.
