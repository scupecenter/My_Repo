-- MSG-1 GAP-4 (migration 2893): the notify level lives on the same own-rows table message_thread_prefs and moves only through
-- the door msg_set_thread_pref. Thread T_ALICE_BOB is Alice and Bob; Carol is not part of it.

-- @case MSG4-01
-- @title The application role cannot write the notify level directly
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
UPDATE message_thread_prefs SET notify = 'first_unread' WHERE thread_id = '{{T_ALICE_BOB}}';
-- @end

-- @case MSG4-02
-- @title Carol sets her notify level on the thread of Alice and Bob through the door
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT msg_set_thread_pref('{{T_ALICE_BOB}}', false, NULL, 'first_unread');
-- @end

-- @case MSG4-03
-- @title Alice sets an unknown notify level through the door
-- @category messages
-- @actor ALICE
-- @region 1
-- @expect error 23514 unknown notification level
SELECT msg_set_thread_pref('{{T_ALICE_BOB}}', false, NULL, 'sometimes');
-- @end

-- @case MSG4-04
-- @title Alice sets first_unread through the door, then keeps it with a mute-only call
-- @category messages
-- @actor ALICE
-- @region 1
-- @expect output first_unread
SELECT msg_set_thread_pref('{{T_ALICE_BOB}}', false, NULL, 'first_unread');
SELECT msg_set_thread_pref('{{T_ALICE_BOB}}', true, NULL, NULL);
SELECT notify FROM message_thread_prefs WHERE thread_id = '{{T_ALICE_BOB}}' AND user_id = '{{ALICE}}';
-- @end
