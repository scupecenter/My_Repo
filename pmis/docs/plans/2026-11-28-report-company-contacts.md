# Report Center step 7: notice to company contacts

Status: built, draft. Contract 0.15.613, db/sql 907 (prisma 1871). Depends on the company contacts (K3) and the Report Center chain.

## Decision
Reports may reach company contacts, but nothing external is sent unless the switch is on. The switch is OFF by default.

## Behaviour
Reports can also reach saved company contacts. Nothing external is sent unless the switch is on. The switch is OFF by default.

## Design
- Setting `reports.company_contacts` {enabled}. Changed by `admin_set_reports_company_contacts` with a reason and version (audited, guarded key).
- `report_company_require_on()` is the one gate. `report_company_prepare` and `report_company_delivery_send` call it, so a direct API call cannot bypass the screen.
- Table `report_delivery_contacts` (RLS, KEEP in `data_reset_plan()`, `pmis_reset_owner` grant). Schedules get `contact_ids`.
- The mail is a notice only (mail has no attachments; contacts have no sign-in). Kind `report_ready`, sent with `mail.sendToAddress` (the 20 per actor and hour limit applies).
- Schedule run: contacts are sent in a savepoint; a failure or OFF is written to `last_error`, the user recipients are not affected.

## Not in scope
Attachments, links, sign-in for contacts, any automatic enabling.

## Tests
Web: picker and switch tests. API: `report-company-contacts.test.ts`. Playwright: `reportCompanyContacts.spec.ts` (EN and AR).
