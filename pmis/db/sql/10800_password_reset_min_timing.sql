-- 10800_password_reset_min_timing: the fixed minimum password-reset timing limit is back (REV-L3).
-- Mirror: db/sql/10800_password_reset_min_timing.sql (kept identical to prisma/migrations/10800_password_reset_min_timing/migration.sql).
--
-- The reset request (migration 0162) never said whether an account matched, but how long it took could: a matched account paid for the database
-- call and the mail queue, an unmatched one did not. The API now enforces a fixed minimum response time on every reset request and pays for a
-- dummy argon2 verify when nothing matched, the same trick the sign-in box uses, so the timing says nothing about the account. No mail change,
-- no other timing change. This migration records that contract next to the function it governs; the limit itself lives in the API code
-- (RESET_MIN_MS in password-reset.service.ts).
COMMENT ON FUNCTION auth_pwreset_request(text, text, inet) IS 'Password-reset request (0162). The API answers every request no faster than a fixed minimum and pays for a dummy argon2 verify when nothing matched, so the time taken says nothing about whether an account matched.';
