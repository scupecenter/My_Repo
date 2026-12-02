-- MSG-1 GAP-2 (migration 2894): a saved reply belongs to the person who wrote it and only that person ever sees it
-- (RLS on message_saved_replies); the rows move only through the msg_saved_reply_* doors. Alice has one (fixture SR_ALICE); Carol has none.

-- @case SR-01
-- @title Carol counts the saved replies (Alice has one)
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM message_saved_replies;
-- @end

-- @case SR-02
-- @title The application role cannot write message_saved_replies directly
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
INSERT INTO message_saved_replies (user_id, title, body) VALUES ('{{CAROL}}', 'Injected', 'Injected text');
-- @end

-- @case SR-03
-- @title Carol deletes Alice's saved reply through the door
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output f
SELECT msg_saved_reply_delete('{{SR_ALICE}}');
-- @end

-- @case SR-04
-- @title Carol rewrites Alice's saved reply through the door
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output t
SELECT msg_saved_reply_save('{{SR_ALICE}}', 'Stolen', 'Stolen text') IS NULL;
-- @end

-- @case SR-05
-- @title Alice edits her own saved reply through the door
-- @category messages
-- @actor ALICE
-- @region 1
-- @expect output t
SELECT msg_saved_reply_save('{{SR_ALICE}}', 'Renamed reply', 'A better text') ->> 'title' = 'Renamed reply';
-- @end
