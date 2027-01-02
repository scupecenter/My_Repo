-- 8614_users_phone_trgm: the /users list `q` filter matches the phone with the same normalisation as the other columns (search_norm), so the
-- phone needs its own trigram index; the name/email/employee_id side is already served by users_search_trgm (0098), and the list query now
-- matches search_user_text() so that index serves it. Mirror: db/sql/8614_users_phone_trgm.sql (kept identical).
--
-- The index expression is exactly the expression the query uses (search_norm(phone)), so the planner can serve the phone branch of the
-- filter with a bitmap index scan; without it the OR over the phone would force a full scan of users on every filtered page.
CREATE INDEX IF NOT EXISTS users_phone_search_trgm ON users USING gin (search_norm(phone) gin_trgm_ops);
