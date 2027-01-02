-- 202701021330_auto_act_smtp_vapid_jobs (AUTO-ACT-SMTP-VAPID-JOBS, contract 0.15.9496): a failed test mail is one-shot - it never joins the retry ladder.
--
-- WHY. A mail of kind `mail.test` is enqueued and sent inside its own request (MailService.test); the API already marks a failed send `rejected`
-- so the System Admin sees the error at once. But when the request dies after mail_claim and before mail_mark (timeout, restart), the mail is left
-- `sending`, the next queue drain claims it as an ordinary mail, and a `failed` outcome then puts it on the retry ladder (mail.retry_minutes, up to
-- five steps): the test keeps retrying for hours in Mail delivery and the jobs screens. A test checks the current settings; retrying it later
-- against possibly changed settings proves nothing, and a stuck "retrying" test row reads as a broken mail system.
--
-- WHAT THIS CHANGES. mail_mark: the retry branch no longer applies to the kind `mail.test`; a failed test goes straight to `dead` with its error,
-- like a permanent refusal. Every other kind keeps the back-off ladder unchanged. The live definition is patched in place with
-- pg_get_functiondef; a missing or doubled anchor fails loudly. No table, no permission key, no role, no grant change.
-- Mirror: db/sql/202701021330_auto_act_smtp_vapid_jobs.sql (kept identical to prisma/migrations/202701021330_auto_act_smtp_vapid_jobs/migration.sql).

DO $aa$
DECLARE
  def text;
  anchor text := $E$IF p_outcome = 'failed' AND m.attempts <= jsonb_array_length(steps) THEN$E$;
  repl   text := $E$IF p_outcome = 'failed' AND m.kind <> 'mail.test' AND m.attempts <= jsonb_array_length(steps) THEN$E$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'mail_mark' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION '9496: function mail_mark not found'; END IF;
  IF position(repl IN def) > 0 THEN RETURN; END IF; -- already one-shot
  IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '9496: anchor not found in mail_mark'; END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION '9496: anchor not unique in mail_mark';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $aa$;
