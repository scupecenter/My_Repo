-- Calls in Connect (migration 8064). The call ledger and the server configuration are definer-only: the application role
-- reads and writes them only through the call_* / calls_config_* doors, and a door never crosses the conversation boundary.
-- CALL_ALICE is the call of the meeting of Alice and Bob; Carol is not part of it.

-- @case CA-01
-- @title Carol counts the call rows
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM connect_calls WHERE id = '{{CALL_ALICE}}';
-- @end

-- @case CA-02
-- @title Carol counts the configuration row
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM connect_calls_config;
-- @end

-- @case CA-03
-- @title The application role cannot write the ledger directly
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error 42501
INSERT INTO connect_calls (kind, ref_id, room, started_by) VALUES ('meeting', '{{MTG_ALICE}}', 'call_injected', '{{CAROL}}');
-- @end

-- @case CA-04
-- @title The application role cannot write the configuration directly
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error 42501
UPDATE connect_calls_config SET api_key = 'injected' WHERE id = 1;
-- @end

-- @case CA-05
-- @title Carol starts a call on the meeting of Alice and Bob through the door
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT call_start('meeting', '{{MTG_ALICE}}');
-- @end

-- @case CA-06
-- @title Carol joins the call through the door
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT call_join('{{CALL_ALICE}}');
-- @end

-- @case CA-07
-- @title Carol reads the call state through the door
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT call_state('{{CALL_ALICE}}');
-- @end

-- @case CA-08
-- @title Carol ends the call through the door
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT call_end('{{CALL_ALICE}}');
-- @end

-- @case CA-09
-- @title Carol reads the server secret through the token door
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT calls_config_for_token();
-- @end

-- @case CA-10
-- @title Carol counts the call delivery rows
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM connect_call_deliveries WHERE call_id = '{{CALL_ALICE}}';
-- @end

-- @case CA-11
-- @title The application role cannot write the delivery log directly
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error 42501
INSERT INTO connect_call_deliveries (call_id, recipient_id, dedupe_key, payload)
VALUES ('{{CALL_ALICE}}', '{{CAROL}}', 'injected', '{"type":"call_incoming"}'::jsonb);
-- @end

-- @case CA-12
-- @title Carol reads the delivery log through the admin door
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT calls_delivery_log(10);
-- @end

-- @case CA-13
-- @title Carol drains deliveries without the signed job context
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT call_delivery_drain(10);
-- @end

-- @case CA-14
-- @title Carol deletes the call server configuration through the admin door
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT admin_clear_calls_config('carol must not delete this', NULL);
-- @end

-- @case CA-15
-- @title Carol records a fake successful connection test through the admin door
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT admin_record_calls_test(true, 'fake proof', repeat('a', 64));
-- @end

-- @case CA-16
-- @title Carol counts the webhook ledger rows
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM connect_call_webhook_events;
-- @end

-- @case CA-17
-- @title Carol records a fake webhook event without the signed job context
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT calls_webhook_record('EV_fake', 'room_finished', 'call_fake', NULL, NULL);
-- @end

-- @case CA-18
-- @title Carol counts the egress ledger rows
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM connect_call_egress WHERE call_id = '{{CALL_ALICE}}';
-- @end

-- @case CA-19
-- @title Carol starts a recording on the call of Alice and Bob through the door
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT call_egress_authorize('{{CALL_ALICE}}');
-- @end

-- @case CA-20
-- @title Carol reads the calls Report Center door (aggregates only)
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect output true
SELECT (calls_report_json('calls') -> 'rows') IS NOT NULL
   AND NOT (calls_report_json('calls')::text LIKE '%room%')
   AND NOT (calls_report_json('calls')::text LIKE '%secret%');
-- @end

-- @case CA-21
-- @title Carol reads the TURN Report Center door without credentials
-- @category calls
-- @actor CAROL
-- @region 1
-- @expect output true
SELECT (calls_report_json('turn') -> 'config' -> 'turn_configured') IS NOT NULL
   AND NOT (calls_report_json('turn')::text LIKE '%turn_secret%')
   AND NOT (calls_report_json('turn')::text LIKE '%credential%');
-- @end
