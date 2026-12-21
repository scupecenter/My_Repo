-- M2 channels (migration 2110). Channel rows follow the same rule as the direct threads of 0011: only current members read
-- them, and the application role never writes the tables directly (only the msg_* doors may). Thread T_ALICE_BOB is Alice
-- and Bob; Carol is not part of it.

-- @case MC-01
-- @title Carol counts the channel thread of Alice and Bob
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM message_threads WHERE id = '{{T_ALICE_BOB}}';
-- @end

-- @case MC-02
-- @title Carol counts the participants of the thread
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM message_participants WHERE thread_id = '{{T_ALICE_BOB}}';
-- @end

-- @case MC-03
-- @title Carol counts her thread preferences of the thread
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM message_thread_prefs WHERE thread_id = '{{T_ALICE_BOB}}';
-- @end

-- @case MC-04
-- @title The application role cannot write message_thread_prefs directly
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
INSERT INTO message_thread_prefs (thread_id, user_id, muted) VALUES ('{{T_ALICE_BOB}}', '{{CAROL}}', true);
-- @end

-- @case MC-05
-- @title Carol adds herself to the channel through the door
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT msg_channel_add('{{T_ALICE_BOB}}', '{{CAROL}}');
-- @end

-- @case MC-06
-- @title Carol removes Bob from the channel through the door
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT msg_channel_remove('{{T_ALICE_BOB}}', '{{BOB}}');
-- @end

-- @case MC-07
-- @title Carol renames the channel through the door
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT msg_channel_rename('{{T_ALICE_BOB}}', 'Injected name');
-- @end

-- @case MC-08
-- @title Carol archives the channel through the door
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT msg_channel_archive('{{T_ALICE_BOB}}', true);
-- @end
