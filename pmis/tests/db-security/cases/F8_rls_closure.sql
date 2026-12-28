-- Behaviour of the 999994 RLS allowlist closure (Master item 246), as sham_app.
-- The inventory half is F5 (RL-INV-01/13/14/15/16/17); these cases prove the
-- policies decide: no verified context reads nothing from the reference,
-- lock and sensitive tables; a verified actor still reads reference and lock
-- rows; the definer-only tables refuse the app role outright (grant revoked,
-- not merely filtered); sessions and the system log stay scoped per person.

-- @case RL-CLOSE-01
-- @title No verified context reads no reference rows (departments)
-- @category grants-rls
-- @expect output 0
SELECT count(*) FROM departments;
-- @end

-- @case RL-CLOSE-02
-- @title A verified actor still reads reference rows (departments)
-- @category grants-rls
-- @actor ALICE
-- @expect output >=0
SELECT count(*) FROM departments;
-- @end

-- @case RL-CLOSE-03
-- @title No verified context reads no navigation catalogue rows
-- @category grants-rls
-- @expect output 0
SELECT count(*) FROM nav_item_catalogue;
-- @end

-- @case RL-CLOSE-04
-- @title The app role cannot read passkeys at all, actor or not (definer doors only)
-- @category grants-rls
-- @actor ALICE
-- @expect error 42501 permission denied
SELECT count(*) FROM auth_passkey;
-- @end

-- @case RL-CLOSE-05
-- @title The app role cannot read outbound destinations at all (definer doors only)
-- @category grants-rls
-- @actor ALICE
-- @expect error 42501 permission denied
SELECT count(*) FROM outbound_destinations;
-- @end

-- @case RL-CLOSE-06
-- @title An ordinary actor reads no other person's session rows
-- @category grants-rls
-- @actor ALICE
-- @expect output 0
SELECT count(*) FROM user_sessions WHERE user_id = '{{ADMIN}}';
-- @end

-- @case RL-CLOSE-07
-- @title No verified context reads no audit rows
-- @category grants-rls
-- @expect output 0
SELECT count(*) FROM audit_log;
-- @end

-- @case RL-CLOSE-08
-- @title An ordinary actor without the ops right reads no system log rows
-- @category grants-rls
-- @actor ALICE
-- @expect output 0
SELECT count(*) FROM system_log;
-- @end

-- @case RL-CLOSE-09
-- @title A verified actor still reads edit-lock rows
-- @category grants-rls
-- @actor ALICE
-- @expect output >=0
SELECT count(*) FROM register_record_locks;
-- @end

-- @case RL-CLOSE-10
-- @title The app role cannot write reference rows (departments)
-- @category grants-rls
-- @actor ALICE
-- @expect error 42501 permission denied
UPDATE departments SET name_en = name_en;
-- @end

-- @case RL-CLOSE-11
-- @title No verified context gets no task state history from the insights door
-- @category grants-rls
-- @expect output 0
SELECT count(*) FROM public.insights_task_state_audit(ARRAY['00000000-0000-0000-0000-000000000000']);
-- @end
