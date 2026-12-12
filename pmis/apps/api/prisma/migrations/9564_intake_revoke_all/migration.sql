-- 9564_intake_revoke_all: defence-in-depth REVOKE ALL on intake_forms and intake_submissions (GRANT-INTAKE-REVOKE).
-- The 0730 line revoked INSERT/UPDATE/DELETE/TRUNCATE but left SELECT (and REFERENCES/TRUNCATE) from the blanket grant.
-- Nothing reaches the tables as an app role: every read and write goes through the definer doors (intake_form_save /
-- intake_form_delete / intake_form_peek / intake_forms_json / intake_submissions_json / intake_submission_log /
-- field_form_submit, owner sham_definer), and the only invoker reader, data_reset_plan, is not executable by the app
-- roles. Row security on both tables is already ENABLE + FORCE. This closes the remaining surface.
-- Mirror: db/sql/9564_intake_revoke_all.sql (kept identical to prisma/migrations/9564_intake_revoke_all/migration.sql).
-- Idempotent: a second run changes nothing.

REVOKE ALL ON public.intake_forms FROM sham_app, pmis_app;
REVOKE ALL ON public.intake_submissions FROM sham_app, pmis_app;
