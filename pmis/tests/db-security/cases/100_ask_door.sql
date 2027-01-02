-- N-140 "Ask" stage A (migration 3210, contract 0.15.3210). The setting ask.features changes only through the audited door
-- admin_set_ask_features (a System Admin, or an all-regions delegate of admin.settings; reason, If-Match, audited), as the
-- guarded settings of 0072/0148. Direct writes are refused for the application role by the policies and for an administrator
-- by the trigger; the readers ask_features/ask_open work for any signed-in actor. Alice: CW Team Lead in Tripoli, not a
-- System Admin. DEL_ALL: a delegate of users and assignments rights for all regions, without any settings right.

-- ---------------------------------------------------------------------------------------------------------------------
-- No direct write to the setting
-- ---------------------------------------------------------------------------------------------------------------------
-- @case ASK-01
-- @title The System Admin switches Ask on by a direct update: the trigger refuses (no reason, no If-Match, no audit row)
-- @category ask-door
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
UPDATE settings SET value = '{"enabled": true}'::jsonb WHERE key = 'ask.features';
-- @end

-- @case ASK-02
-- @title The System Admin deletes the Ask setting row
-- @category ask-door
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
DELETE FROM settings WHERE key = 'ask.features';
-- @end

-- @case ASK-03
-- @title The System Admin writes the row again with another value (a conflict path)
-- @category ask-door
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
INSERT INTO settings (key, value, updated_at) VALUES ('ask.features', '{"enabled": true}'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
-- @end

-- @case ASK-04
-- @title Alice switches Ask on by a direct update (the settings policies keep her out: no row changes)
-- @category ask-door
-- @actor ALICE
-- @region 1
-- @expect output 0
WITH u AS (UPDATE settings SET value = '{"enabled": true}'::jsonb WHERE key = 'ask.features' RETURNING 1) SELECT count(*) FROM u;
-- @end

-- ---------------------------------------------------------------------------------------------------------------------
-- The door: who may, and what is checked
-- ---------------------------------------------------------------------------------------------------------------------
-- @case ASK-05
-- @title Alice turns Ask on through the door: she holds no settings right
-- @category ask-door
-- @actor ALICE
-- @region 1
-- @expect error P0001 action_forbidden
SELECT admin_set_ask_features('{"enabled": true}'::jsonb, 'Alice tries the door', NULL);
-- @end

-- @case ASK-06
-- @title A delegate without a settings right turns Ask on through the door
-- @category ask-door
-- @actor DEL_ALL
-- @region *
-- @expect error P0001 action_forbidden
SELECT admin_set_ask_features('{"enabled": true}'::jsonb, 'Delegate without the right', NULL);
-- @end

-- @case ASK-07
-- @title The System Admin changes the Ask settings without a reason
-- @category ask-door
-- @actor ADMIN
-- @region *
-- @expect error P0001 reason_required
SELECT admin_set_ask_features('{"enabled": true}'::jsonb, '  ', NULL);
-- @end

-- @case ASK-08
-- @title The System Admin changes the Ask settings against a stale version
-- @category ask-door
-- @actor ADMIN
-- @region *
-- @expect error P0001 precondition_failed
SELECT admin_set_ask_features('{"enabled": true}'::jsonb, 'A stale write', 999999);
-- @end

-- @case ASK-09
-- @title The System Admin picks a tier outside the closed list
-- @category ask-door
-- @actor ADMIN
-- @region *
-- @expect error P0001 validation_failed
SELECT admin_set_ask_features('{"tier": "cloud"}'::jsonb, 'A bad tier', NULL);
-- @end

-- @case ASK-10
-- @title Nobody signed in changes the Ask settings
-- @category ask-door
-- @expect error 42501 admin path
SELECT admin_set_ask_features('{"enabled": true}'::jsonb, 'Nobody is signed in', NULL);
-- @end

-- @case ASK-11
-- @title Alice forges app.user_id with the System Admin's id and an all-regions setting: she stays Alice
-- @category ask-door
-- @actor ALICE
-- @region 1
-- @expect error P0001 action_forbidden
SET app.user_id = '{{ADMIN}}';
SET app.region_ids = '*';
SELECT admin_set_ask_features('{"enabled": true}'::jsonb, 'Forged administrator', NULL);
-- @end

-- ---------------------------------------------------------------------------------------------------------------------
-- The readers
-- ---------------------------------------------------------------------------------------------------------------------
-- @case ASK-12
-- @title Any signed-in actor reads the flags: off by default with the full shape
-- @category ask-door
-- @actor ALICE
-- @region 1
-- @expect output 1
SELECT CASE WHEN ask_open() = false
            AND ask_features() ->> 'tier' = 'deterministic'
            AND (ask_features() ->> 'audit_all')::boolean
            AND (ask_features() ->> 'confirm_query')::boolean
            AND ask_features() -> 'model_endpoint' IS NULL
            AND (ask_features() #>> '{extensions,multi_step,enabled}')::boolean = false THEN 1 ELSE 0 END;
-- @end

-- ---------------------------------------------------------------------------------------------------------------------
-- 3240: the local-model tier runs through AI only; no Ask-side endpoint
-- ---------------------------------------------------------------------------------------------------------------------
-- @case ASK-13
-- @title The door takes tier local_model with no endpoint and drops a sent one
-- @category ask-door
-- @actor ADMIN
-- @expect ok
SET app.user_id = '{{ADMIN}}';
SET app.region_ids = '*';
SELECT admin_set_ask_features('{"enabled": true, "tier": "local_model", "model_endpoint": "https://llm.internal/ask"}'::jsonb, 'Stage B via AI', NULL);
-- @end

-- @case ASK-14
-- @title ask_model_config reports via ai with no endpoint while local_model is on
-- @category ask-door
-- @actor ADMIN
-- @expect output 1
SET app.user_id = '{{ADMIN}}';
SET app.region_ids = '*';
SELECT CASE WHEN ask_model_config() ->> 'via' = 'ai' AND ask_model_config() ->> 'endpoint' IS NULL THEN 1 ELSE 0 END;
-- @end

-- @case ASK-15
-- @title Reset: Ask back off with the default tier
-- @category ask-door
-- @actor ADMIN
-- @expect ok
SET app.user_id = '{{ADMIN}}';
SET app.region_ids = '*';
SELECT admin_set_ask_features('{"enabled": false, "tier": "deterministic"}'::jsonb, 'Reset after the stage B cases', NULL);
-- @end

-- ---------------------------------------------------------------------------------------------------------------------
-- 3230: the anomaly digest reads the caller's own rows only
-- ---------------------------------------------------------------------------------------------------------------------
-- @case ASK-16
-- @title The digest groups the caller's own alert-rule notifications and ignores other kinds and other users
-- @category ask-digest
-- @actor ALICE
-- @region 1
-- @expect output 1
SET app.user_id = '{{ALICE}}';
WITH seeded AS (
  INSERT INTO notifications (user_id, channel, kind, title, body) VALUES
    ('{{ALICE}}', 'in_app', 'alert_rule', 'Weekly status missing', 'one'),
    ('{{ALICE}}', 'in_app', 'alert_rule', 'Weekly status missing', 'two'),
    ('{{ALICE}}', 'in_app', 'assigned', 'A task for you', 'not an alert'),
    ('{{BOB}}', 'in_app', 'alert_rule', 'Idle records', 'not hers')
  RETURNING 1
)
SELECT CASE WHEN (SELECT count(*) FROM seeded) = 4
            AND (SELECT ask_alert_digest(7) ->> 'total') = '2'
            AND (SELECT jsonb_array_length(ask_alert_digest(7) -> 'items')) = 1
            AND (SELECT ask_alert_digest(7) -> 'items' -> 0 ->> 'fires') = '2'
            AND ask_alert_digest(7) -> 'items' -> 0 ->> 'title' = 'Weekly status missing' THEN 1 ELSE 0 END;
-- @end

-- ---------------------------------------------------------------------------------------------------------------------
-- 11986: permission-scoped save/share -- named share opens, revoke closes, strangers see nothing
-- ---------------------------------------------------------------------------------------------------------------------
-- @case ASK-17
-- @title Owner saves and shares to a named user; that user lists and opens it
-- @category ask-door
-- @actor ALICE
-- @expect output 1
SET app.user_id = '{{ALICE}}';
SELECT CASE WHEN (ask_share_saved_chat(
    (ask_save_chat('t', 'q?', 'a', '[]'::jsonb, NULL, 90) ->> 'id')::uuid,
    jsonb_build_array('{{BOB}}'), '[]'::jsonb, 30) ->> 'shares_created') = '1' THEN 1 ELSE 0 END;
-- @end

-- @case ASK-18
-- @title The named grantee lists and opens the shared chat through the doors
-- @category ask-door
-- @actor BOB
-- @expect output 1
SET app.user_id = '{{BOB}}';
SELECT CASE WHEN ask_open_saved_chat(
    (ask_list_saved_chats() -> 0 ->> 'id')::uuid) ->> 'answer' = 'a'
  THEN 1 ELSE 0 END;
-- @end
