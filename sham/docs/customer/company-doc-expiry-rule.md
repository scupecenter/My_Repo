# Company document expiry rule

An alert rule that tells the right people when a document of a company (commercial registration, tax, insurance, safety, trade licence, ISO, staff certificates) is about to expire or has expired.

## Set it up
1. Open Settings > Automation > Rules and choose New rule.
2. Pick the kind "Company document expires".
3. Document type: leave empty for every type, or type the code of one (for example `insurance`).
4. Days: leave empty to use the lead days of each document type (Settings > Companies > document types), or enter 0 to 365 to use your own window.
5. Choose who receives it (System Admins, or a module), write the English and Arabic text, and save with a reason.

## Text placeholders
`{{company}}`, `{{type}}`, `{{date}}` (the expiry date), `{{days}}` (days left, negative once expired).

## What it does
- One notification per document and expiry date, in the language of each recipient. It does not repeat every day.
- A document that was renewed (a newer active document of the same company and type) is skipped.
- Information only. Nothing is blocked, changed or deleted. The fixed alert that the company documents already send stays as it is; this rule is an extra, configurable one.
