# AH-32: no platform or product names in the UI

Owner row AH-32: no third-party platform or product name in UI labels, themes or i18n, EN and AR. Names are generic.

- Microsoft 365 becomes "company sign-in" / "your company account" (login button, step-up, profile notices, audit log label, passkeys note, employee-ID notice). AR: "company sign-in" / "company account".
- Excel becomes "spreadsheet" (export buttons, import titles, format pickers, hints, the archive and structure notes). AR: "data table". File extensions (.xlsx, PDF, DOCX) stay: they are formats, not products.
- WhatsApp, Telegram become "messaging apps" (number-based and bot-based); Slack or Teams becomes "team chat"; Outlook, Google, Apple calendar becomes "any calendar app"; Microsoft or Google Authenticator becomes "an authenticator app".
- The server messages the UI shows (profile notices, spreadsheet upload errors, the employee-ID notice, the MFA exemption notice) use the same words, and the mock handlers mirror them.
- Themes are Light, Dark and the brand colours only: no platform names found.
- Guard: `apps/web/src/i18n/genericNames.test.ts` fails when a platform or product name appears in en.json or ar.json.
- Not changed: identifiers (`m365`, `auth_oidc`, test ids, library names), code comments, and the sign-in protocol itself. No migration, no contract change.
