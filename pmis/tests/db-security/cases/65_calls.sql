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
