# Plan: RPT-16 least privilege on the report tables

1. Merge main into the open Report Center branch (one conflict, Settings.tsx, both sides kept).
2. Migration 1873 (additive): force row security, revoke from the application role, audit trigger on the contact rows. Mirror in `db/sql` byte for byte.
3. `app_grants.sql`: one `REVOKE ALL` line so the post-migrate blanket grant does not undo step 2.
4. Test `report-tables-privilege.test.ts`: forced policy and owner, no rights for PUBLIC or the application role, exact other grants, audit row on send.
5. Align the report code and tests with main (limit as string, run answers 200, revoke result cast, Companies view on the contact sender).
6. Docs: spec, this plan, changelog fragment, HANDOVER line.
